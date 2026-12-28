import { PocketError } from './pocket-error.mjs'
import {
  MAX_CHALLENGES,
  b64url,
  encoder,
  fromB64url,
  importDevicePublicKey,
  sanitizeDevice,
  sanitizeSession,
  sha256,
  subtle
} from './security-helpers.mjs'
import { RemoteSecurityBase } from './remote-security-base.mjs'

export {
  AUTH_CHALLENGE_TTL_MS,
  MAX_DEVICES_LIMIT,
  PAIRING_INVITE_TTL_MS,
  PAIRING_REQUEST_TTL_MS,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS
} from './security-helpers.mjs'

export class RemoteSecurity extends RemoteSecurityBase {
  async createAuthChallenge({ deviceId, origin } = {}) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const device = this.getDevice(deviceId)
      if (!device || !origin || device.origin !== origin) {
        this.addHistory('auth_challenge', 'failure', { detail: 'device_not_authorized' })
        this.store.scheduleSave()
        throw new PocketError(
          401,
          'device_not_authorized',
          'Este dispositivo precisa ser pareado novamente.'
        )
      }
      if (this.challenges.size >= MAX_CHALLENGES) {
        const oldest = this.challenges.keys().next().value
        if (oldest !== undefined) {
          this.challenges.delete(oldest)
        }
      }
      const now = this.now()
      const challengeId = this.randomBytesFn(18).toString('base64url')
      const nonce = this.randomBytesFn(32).toString('base64url')
      const challenge = `saker-mobile-auth-v1\n${device.id}\n${origin}\n${challengeId}\n${now}\n${nonce}`
      this.challenges.set(challengeId, {
        deviceId: device.id,
        origin,
        challenge,
        expiresAt: now + this.challengeTtlMs
      })
      return { challengeId, challenge, expiresAt: now + this.challengeTtlMs }
    })
  }

  async verifyAuth({ challengeId, deviceId, signature, origin } = {}) {
    return this.serialize(async () => {
      await this.ready
      this.pruneEphemeral()
      const challenge =
        typeof challengeId === 'string' ? this.challenges.get(challengeId) : undefined
      if (challenge) {
        this.challenges.delete(challengeId)
      }
      if (!challenge || challenge.expiresAt <= this.now()) {
        this.addHistory('auth_verify', 'failure', { detail: 'challenge_invalid' })
        this.store.scheduleSave()
        throw new PocketError(401, 'challenge_invalid', 'Desafio expirado ou já usado.')
      }
      const device = this.getDevice(deviceId)
      if (
        !device ||
        challenge.deviceId !== deviceId ||
        challenge.origin !== origin ||
        device.origin !== origin
      ) {
        this.addHistory('auth_verify', 'failure', {
          deviceId: device?.id ?? null,
          deviceName: device?.name ?? null,
          detail: 'identity_mismatch'
        })
        this.store.scheduleSave()
        throw new PocketError(
          401,
          'device_not_authorized',
          'Este dispositivo precisa ser pareado novamente.'
        )
      }
      const signatureBytes = fromB64url(signature)
      if (!signatureBytes || signatureBytes.length !== 64) {
        this.addHistory('auth_verify', 'failure', {
          deviceId: device.id,
          deviceName: device.name,
          detail: 'bad_signature'
        })
        this.store.scheduleSave()
        throw new PocketError(401, 'invalid_signature', 'Assinatura do dispositivo inválida.')
      }
      let verified = false
      try {
        const key = await importDevicePublicKey(device.publicKeyJwk)
        verified = await subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          signatureBytes,
          encoder.encode(challenge.challenge)
        )
      } catch {
        verified = false
      }
      if (!verified) {
        this.addHistory('auth_verify', 'failure', {
          deviceId: device.id,
          deviceName: device.name,
          detail: 'bad_signature'
        })
        this.store.scheduleSave()
        throw new PocketError(401, 'invalid_signature', 'Assinatura do dispositivo inválida.')
      }
      const now = this.now()
      device.lastAccessAt = now
      const created = this.createSession(device, origin)
      this.addHistory('auth_verify', 'success', {
        deviceId: device.id,
        deviceName: device.name
      })
      await this.store.save()
      return created
    })
  }

  createSession(device, origin) {
    const now = this.now()
    const token = this.randomBytesFn(32).toString('base64url')
    const session = {
      id: this.randomBytesFn(12).toString('base64url'),
      deviceId: device.id,
      origin,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + this.sessionTtlMs,
      idleExpiresAt: now + this.sessionIdleTtlMs
    }
    this.sessions.set(b64url(sha256(token)), session)
    return {
      sessionToken: token,
      session: sanitizeSession(session),
      device: sanitizeDevice(device),
      permissions: [...device.permissions]
    }
  }

  getSession(token) {
    if (typeof token !== 'string' || !token) {
      return null
    }
    return this.sessions.get(b64url(sha256(token))) ?? null
  }

  async authenticateSession(token, origin, { touch = true } = {}) {
    await this.ready
    this.pruneEphemeral()
    const tokenHash = b64url(sha256(String(token ?? '')))
    const session = this.sessions.get(tokenHash)
    if (!session) {
      return null
    }
    const now = this.now()
    if (session.expiresAt <= now || session.idleExpiresAt <= now) {
      this.sessions.delete(tokenHash)
      const device = this.getDevice(session.deviceId)
      this.addHistory('session_expired', 'info', {
        deviceId: session.deviceId,
        deviceName: device?.name ?? null
      })
      this.store.scheduleSave()
      return null
    }
    if (origin !== session.origin) {
      return null
    }
    const device = this.getDevice(session.deviceId)
    if (!device) {
      this.sessions.delete(tokenHash)
      return null
    }
    if (touch) {
      session.lastSeenAt = now
      session.idleExpiresAt = now + this.sessionIdleTtlMs
      device.lastAccessAt = now
      if (now - this.lastAccessPersistAt > 60_000) {
        this.lastAccessPersistAt = now
        this.store.scheduleSave()
      }
    }
    return {
      session,
      device,
      permissions: [...device.permissions],
      tokenHash
    }
  }

  async rotateSession(token, origin) {
    return this.serialize(async () => {
      await this.ready
      const authenticated = await this.authenticateSession(token, origin)
      if (!authenticated) {
        throw new PocketError(
          401,
          'session_invalid',
          'Sua sessão expirou. Reconecte o dispositivo.'
        )
      }
      this.sessions.delete(authenticated.tokenHash)
      return this.createSession(authenticated.device, origin)
    })
  }

  async revokeSession(token) {
    return this.serialize(async () => {
      await this.ready
      const tokenHash = b64url(sha256(String(token ?? '')))
      const session = this.sessions.get(tokenHash)
      if (!session) {
        return false
      }
      this.sessions.delete(tokenHash)
      const device = this.getDevice(session.deviceId)
      this.addHistory('session_revoked', 'success', {
        deviceId: session.deviceId,
        deviceName: device?.name ?? null
      })
      await this.store.save()
      return true
    })
  }
}
