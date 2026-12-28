import { randomBytes } from 'node:crypto'
import { PocketError } from './pocket-error.mjs'
import { ALL_DEVICE_PERMISSIONS, SecurityStore } from './security-store.mjs'
import {
  AUTH_CHALLENGE_TTL_MS,
  EMAIL_PATTERN,
  MAX_DEVICES_LIMIT,
  MAX_HISTORY,
  MAX_PENDING_REQUESTS,
  PAIRING_INVITE_TTL_MS,
  PAIRING_REQUEST_TTL_MS,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  b64url,
  sanitizeDevice,
  sanitizeKeyJwk,
  sanitizePending,
  sanitizeSession,
  sha256,
  safeEqualText,
  safeName,
  subtle,
  validatePermissions
} from './security-helpers.mjs'

export class RemoteSecurityBase {
  constructor({
    file,
    seal = null,
    unseal = null,
    log = () => {},
    now = () => Date.now(),
    store = null,
    inviteTtlMs = PAIRING_INVITE_TTL_MS,
    pairingRequestTtlMs = PAIRING_REQUEST_TTL_MS,
    challengeTtlMs = AUTH_CHALLENGE_TTL_MS,
    sessionTtlMs = SESSION_ABSOLUTE_TTL_MS,
    sessionIdleTtlMs = SESSION_IDLE_TTL_MS,
    randomBytesFn = (size) => randomBytes(size)
  } = {}) {
    this.log = log
    this.now = now
    this.inviteTtlMs = inviteTtlMs
    this.pairingRequestTtlMs = pairingRequestTtlMs
    this.challengeTtlMs = challengeTtlMs
    this.sessionTtlMs = sessionTtlMs
    this.sessionIdleTtlMs = sessionIdleTtlMs
    this.randomBytesFn = randomBytesFn
    this.store =
      store ??
      new SecurityStore({
        ...(file !== undefined ? { file } : {}),
        seal,
        unseal,
        log
      })
    this.ready = this.store.load()
    this.invitation = null
    this.pending = new Map()
    this.challenges = new Map()
    this.sessions = new Map()
    this.remoteOrigin = null
    this.lastAccessPersistAt = 0
    this.operations = Promise.resolve()
  }

  get state() {
    return this.store.state
  }

  whenReady() {
    return this.ready
  }

  serialize(operation) {
    const run = this.operations.then(operation, operation)
    this.operations = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  async save() {
    await this.ready
    await this.store.save()
  }

  addHistory(type, outcome, extra = {}) {
    const entry = {
      at: this.now(),
      type,
      outcome,
      deviceId: typeof extra.deviceId === 'string' ? extra.deviceId.slice(0, 80) : null,
      deviceName:
        typeof extra.deviceName === 'string' ? safeName(extra.deviceName, '') || null : null,
      detail: typeof extra.detail === 'string' ? extra.detail.slice(0, 160) : null
    }
    this.state.authHistory.push(entry)
    if (this.state.authHistory.length > MAX_HISTORY) {
      this.state.authHistory.splice(0, this.state.authHistory.length - MAX_HISTORY)
    }
    return entry
  }

  async recordEvent(type, outcome, extra = {}) {
    return this.serialize(async () => {
      await this.ready
      this.addHistory(type, outcome, extra)
      await this.store.save()
    })
  }

  pruneEphemeral() {
    const now = this.now()
    if (this.invitation && this.invitation.expiresAt <= now) {
      this.invitation = null
    }
    for (const [id, pending] of this.pending) {
      if (pending.status === 'pending' && pending.expiresAt <= now) {
        pending.status = 'expired'
      }
      if (pending.cleanupAt && pending.cleanupAt <= now) {
        this.pending.delete(id)
      }
    }
    for (const [id, challenge] of this.challenges) {
      if (challenge.expiresAt <= now) {
        this.challenges.delete(id)
      }
    }
    for (const [hash, session] of this.sessions) {
      if (session.expiresAt <= now || session.idleExpiresAt <= now) {
        this.sessions.delete(hash)
      }
    }
  }

  getDevice(deviceId) {
    if (typeof deviceId !== 'string') {
      return null
    }
    return this.state.devices.find((device) => device.id === deviceId) ?? null
  }

  activePendingCount() {
    let count = 0
    for (const pending of this.pending.values()) {
      if (pending.status === 'pending' && pending.expiresAt > this.now()) {
        count += 1
      }
    }
    return count
  }

  async updateSettings(patchInput) {
    return this.serialize(async () => {
      await this.ready
      const patch = patchInput && typeof patchInput === 'object' ? patchInput : {}
      let nextEmail = this.state.authorizedEmail
      let nextMaxDevices = this.state.maxDevices
      if ('authorizedEmail' in patch) {
        const email =
          typeof patch.authorizedEmail === 'string'
            ? patch.authorizedEmail.trim().toLowerCase()
            : ''
        if (email.length > 254 || (email && !EMAIL_PATTERN.test(email))) {
          throw new PocketError(400, 'invalid_email', 'Informe um e-mail autorizado válido.')
        }
        nextEmail = email
      }
      if ('maxDevices' in patch) {
        const parsed = Number(patch.maxDevices)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DEVICES_LIMIT) {
          throw new PocketError(
            400,
            'invalid_device_limit',
            `O limite de dispositivos deve ficar entre 1 e ${MAX_DEVICES_LIMIT}.`
          )
        }
        if (parsed < this.state.devices.length) {
          throw new PocketError(
            409,
            'device_limit_below_current',
            'Revogue dispositivos antes de reduzir o limite abaixo da quantidade atual.'
          )
        }
        nextMaxDevices = parsed
      }
      const emailChanged = nextEmail !== this.state.authorizedEmail
      const maxChanged = nextMaxDevices !== this.state.maxDevices
      if (!emailChanged && !maxChanged) {
        return this.buildSnapshot()
      }
      this.state.authorizedEmail = nextEmail
      this.state.maxDevices = nextMaxDevices
      if (emailChanged) {
        this.sessions.clear()
        this.challenges.clear()
        this.pending.clear()
        this.invitation = null
        this.addHistory('security_settings_changed', 'info', { detail: 'authorized_email' })
      } else {
        this.addHistory('security_settings_changed', 'info', { detail: 'max_devices' })
      }
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async ensureInvitation() {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      if (
        this.activePendingCount() >= MAX_PENDING_REQUESTS ||
        this.state.devices.length >= this.state.maxDevices
      ) {
        return null
      }
      const now = this.now()
      if (this.invitation && this.invitation.expiresAt > now) {
        return { token: this.invitation.token, expiresAt: this.invitation.expiresAt }
      }
      const token = this.randomBytesFn(32).toString('base64url')
      this.invitation = {
        token,
        expiresAt: now + this.inviteTtlMs
      }
      return { token, expiresAt: this.invitation.expiresAt }
    })
  }

  async rotatePairingInvitation() {
    return this.serialize(async () => {
      await this.ready
      this.invitation = null
      this.pending.clear()
      this.challenges.clear()
      this.addHistory('pairing_link_rotated', 'info')
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async requestPairing({ invite, publicKeyJwk, deviceName, origin } = {}) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      if (!this.remoteOrigin || origin !== this.remoteOrigin) {
        throw new PocketError(
          403,
          'origin_mismatch',
          'Abra o QR code pelo endereço atual do túnel.'
        )
      }
      if (this.state.devices.length >= this.state.maxDevices) {
        throw new PocketError(
          409,
          'device_limit_reached',
          'O limite de dispositivos autorizados já foi atingido. Revogue um dispositivo no PC.'
        )
      }
      if (this.activePendingCount() >= MAX_PENDING_REQUESTS) {
        throw new PocketError(
          409,
          'pairing_busy',
          'Já existe um pareamento aguardando aprovação no PC.'
        )
      }
      if (
        !this.invitation ||
        this.invitation.expiresAt <= this.now() ||
        !safeEqualText(this.invitation.token, invite)
      ) {
        throw new PocketError(401, 'invalid_invitation', 'QR code expirado ou já utilizado.')
      }
      let publicKey
      try {
        publicKey = sanitizeKeyJwk(publicKeyJwk)
        if (!publicKey) {
          throw new Error('invalid')
        }
        await subtle.importKey('jwk', publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
          'verify'
        ])
      } catch {
        throw new PocketError(400, 'invalid_device_key', 'Chave pública do dispositivo inválida.')
      }
      this.invitation = null
      const now = this.now()
      const id = this.randomBytesFn(18).toString('base64url')
      const pollSecret = this.randomBytesFn(32).toString('base64url')
      const codeBytes = this.randomBytesFn(4)
      const verificationCode = String(codeBytes.readUInt32BE(0) % 1_000_000).padStart(6, '0')
      const pending = {
        id,
        pollSecretHash: b64url(sha256(pollSecret)),
        verificationCode,
        deviceName: safeName(deviceName),
        publicKeyJwk: publicKey,
        origin,
        createdAt: now,
        expiresAt: now + this.pairingRequestTtlMs,
        status: 'pending',
        deviceId: null,
        cleanupAt: now + this.pairingRequestTtlMs + 10 * 60 * 1000
      }
      this.pending.set(id, pending)
      this.addHistory('pairing_requested', 'info', { deviceName: pending.deviceName })
      await this.store.save()
      return {
        requestId: id,
        pollSecret,
        verificationCode,
        expiresAt: pending.expiresAt
      }
    })
  }

  pendingList() {
    this.pruneEphemeral()
    return [...this.pending.values()]
      .filter((pending) => pending.status === 'pending')
      .map(sanitizePending)
  }

  async cancelPairing({ requestId, pollSecret, origin } = {}) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const pending = typeof requestId === 'string' ? this.pending.get(requestId) : null
      if (!pending || origin !== pending.origin) {
        return { cancelled: false }
      }
      if (!safeEqualText(pending.pollSecretHash, b64url(sha256(String(pollSecret ?? ''))))) {
        throw new PocketError(401, 'pairing_unauthorized', 'Consulta de pareamento inválida.')
      }
      if (pending.status === 'pending') {
        this.pending.delete(pending.id)
        this.addHistory('pairing_cancelled', 'info', { deviceName: pending.deviceName })
        await this.store.save()
      }
      return { cancelled: true }
    })
  }

  async approvePairing(requestId) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const pending = typeof requestId === 'string' ? this.pending.get(requestId) : null
      if (!pending || pending.status !== 'pending') {
        throw new PocketError(
          404,
          'pairing_not_found',
          'Pedido de pareamento não encontrado ou expirado.'
        )
      }
      if (pending.origin !== this.remoteOrigin) {
        throw new PocketError(
          409,
          'origin_changed',
          'O endereço do túnel mudou. Gere um novo QR code.'
        )
      }
      if (this.state.devices.length >= this.state.maxDevices) {
        throw new PocketError(
          409,
          'device_limit_reached',
          'O limite de dispositivos autorizados já foi atingido. Revogue um dispositivo antes de aprovar.'
        )
      }
      const device = {
        id: this.randomBytesFn(18).toString('base64url'),
        name: pending.deviceName,
        publicKeyJwk: pending.publicKeyJwk,
        origin: pending.origin,
        createdAt: this.now(),
        lastAccessAt: null,
        permissions: [...ALL_DEVICE_PERMISSIONS]
      }
      this.state.devices.push(device)
      pending.status = 'approved'
      pending.deviceId = device.id
      this.addHistory('pairing_approved', 'success', {
        deviceId: device.id,
        deviceName: device.name
      })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async rejectPairing(requestId) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const pending = typeof requestId === 'string' ? this.pending.get(requestId) : null
      if (!pending || pending.status !== 'pending') {
        throw new PocketError(404, 'pairing_not_found', 'Pedido de pareamento não encontrado.')
      }
      pending.status = 'rejected'
      this.addHistory('pairing_rejected', 'info', {
        deviceName: pending.deviceName
      })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async getPairingStatus({ requestId, pollSecret, origin } = {}) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const pending = typeof requestId === 'string' ? this.pending.get(requestId) : null
      if (!pending || origin !== pending.origin) {
        throw new PocketError(404, 'pairing_not_found', 'Pedido de pareamento não encontrado.')
      }
      if (!safeEqualText(pending.pollSecretHash, b64url(sha256(String(pollSecret ?? ''))))) {
        throw new PocketError(401, 'pairing_unauthorized', 'Consulta de pareamento inválida.')
      }
      if (pending.status === 'approved') {
        return { status: 'approved', deviceId: pending.deviceId }
      }
      if (pending.status === 'rejected') {
        return { status: 'rejected' }
      }
      if (pending.status === 'expired' || pending.expiresAt <= this.now()) {
        pending.status = 'expired'
        return { status: 'expired' }
      }
      return { status: 'pending', expiresAt: pending.expiresAt }
    })
  }

  async revokeAllSessions() {
    return this.serialize(async () => {
      await this.ready
      const count = this.sessions.size
      this.sessions.clear()
      this.addHistory('all_sessions_revoked', 'success', { detail: `${count} sessão(ões)` })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async revokeDevice(deviceId) {
    return this.serialize(async () => {
      await this.ready
      const index = this.state.devices.findIndex((device) => device.id === deviceId)
      if (index === -1) {
        throw new PocketError(404, 'device_not_found', 'Dispositivo não encontrado.')
      }
      const [device] = this.state.devices.splice(index, 1)
      for (const [hash, session] of this.sessions) {
        if (session.deviceId === device.id) {
          this.sessions.delete(hash)
        }
      }
      for (const [id, challenge] of this.challenges) {
        if (challenge.deviceId === device.id) {
          this.challenges.delete(id)
        }
      }
      this.addHistory('device_revoked', 'success', {
        deviceId: device.id,
        deviceName: device.name
      })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async setDevicePermissions(deviceId, permissions) {
    return this.serialize(async () => {
      await this.ready
      const device = this.getDevice(deviceId)
      if (!device) {
        throw new PocketError(404, 'device_not_found', 'Dispositivo não encontrado.')
      }
      device.permissions = validatePermissions(permissions)
      this.addHistory('device_permissions_changed', 'info', {
        deviceId: device.id,
        deviceName: device.name
      })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async emergencyLock() {
    return this.serialize(async () => {
      await this.ready
      const deviceCount = this.state.devices.length
      const sessionCount = this.sessions.size
      this.sessions.clear()
      this.challenges.clear()
      this.pending.clear()
      this.invitation = null
      this.state.devices = []
      this.addHistory('emergency_lock', 'success', {
        detail: `${deviceCount} dispositivo(s) e ${sessionCount} sessão(ões) revogados`
      })
      await this.store.save()
      return this.buildSnapshot()
    })
  }

  async syncRemoteOrigin(origin) {
    return this.serialize(async () => {
      await this.ready
      const normalized = typeof origin === 'string' && origin ? origin : null
      if (normalized === this.remoteOrigin) {
        return false
      }
      const previous = this.remoteOrigin
      this.remoteOrigin = normalized
      this.sessions.clear()
      this.challenges.clear()
      if (normalized) {
        const devicesBefore = this.state.devices.length
        this.state.devices = this.state.devices.filter((device) => device.origin === normalized)
        if (this.state.devices.length !== devicesBefore) {
          this.addHistory('origin_changed', 'info', {
            detail: 'dispositivos_de_outro_endereco_removidos'
          })
        }
        for (const [id, pending] of this.pending) {
          if (pending.origin !== normalized) {
            this.pending.delete(id)
          }
        }
        if (previous !== normalized) {
          this.invitation = null
        }
        await this.store.save()
      } else if (previous) {
        this.store.scheduleSave()
      }
      return true
    })
  }

  buildSnapshot() {
    this.pruneEphemeral()
    const devices = [...this.state.devices].sort((a, b) => a.createdAt - b.createdAt)
    const deviceNames = new Map(devices.map((device) => [device.id, device.name]))
    const sessions = [...this.sessions.values()]
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .map((session) => ({
        ...sanitizeSession(session),
        deviceName: deviceNames.get(session.deviceId) ?? 'Dispositivo'
      }))
    const now = this.now()
    return {
      authorizedEmail: this.state.authorizedEmail,
      maxDevices: this.state.maxDevices,
      devices: devices.map(sanitizeDevice),
      sessions,
      history: this.state.authHistory.slice(-80).toReversed(),
      pendingPairings: this.pendingList(),
      pairing: {
        active: Boolean(this.invitation && this.invitation.expiresAt > now),
        expiresAt:
          this.invitation && this.invitation.expiresAt > now ? this.invitation.expiresAt : null
      }
    }
  }

  async getManagementSnapshot() {
    return this.serialize(async () => {
      await this.ready
      return this.buildSnapshot()
    })
  }

  getPublicSummary() {
    this.pruneEphemeral()
    return {
      authorizedEmail: this.state.authorizedEmail,
      maxDevices: this.state.maxDevices,
      deviceCount: this.state.devices.length,
      pendingPairings: this.pendingList()
    }
  }
}
