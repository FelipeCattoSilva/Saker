import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { DATA_DIR } from './config.mjs'

const STORE_VERSION = 1
const MAX_HISTORY = 200
const MAX_DEVICES_LIMIT = 10
export const ALL_DEVICE_PERMISSIONS = ['chats:read', 'chats:send', 'chats:actions']

function defaultState() {
  return {
    version: STORE_VERSION,
    authorizedEmail: '',
    maxDevices: 1,
    devices: [],
    authHistory: []
  }
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().slice(0, 254) : ''
}

function normalizePermissions(value) {
  if (!Array.isArray(value)) {
    return [...ALL_DEVICE_PERMISSIONS]
  }
  const allowed = new Set(ALL_DEVICE_PERMISSIONS)
  return [...new Set(value.filter((entry) => typeof entry === 'string' && allowed.has(entry)))]
}

function normalizeDevice(value) {
  if (!value || typeof value !== 'object') {
    return null
  }
  const { id, name, publicKeyJwk, origin, createdAt, lastAccessAt, permissions } = value
  if (
    typeof id !== 'string' ||
    !/^[A-Za-z0-9_-]{8,80}$/.test(id) ||
    typeof name !== 'string' ||
    !publicKeyJwk ||
    typeof publicKeyJwk !== 'object' ||
    typeof origin !== 'string' ||
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt)
  ) {
    return null
  }
  return {
    id,
    name: name.trim().slice(0, 60) || 'Celular',
    publicKeyJwk,
    origin,
    createdAt,
    lastAccessAt:
      typeof lastAccessAt === 'number' && Number.isFinite(lastAccessAt) ? lastAccessAt : null,
    permissions: normalizePermissions(permissions)
  }
}

function normalizeHistoryEntry(value) {
  if (!value || typeof value !== 'object' || typeof value.at !== 'number') {
    return null
  }
  const type = typeof value.type === 'string' ? value.type.slice(0, 60) : ''
  const outcome = typeof value.outcome === 'string' ? value.outcome.slice(0, 20) : 'info'
  if (!type) {
    return null
  }
  return {
    at: value.at,
    type,
    outcome,
    deviceId: typeof value.deviceId === 'string' ? value.deviceId.slice(0, 80) : null,
    deviceName: typeof value.deviceName === 'string' ? value.deviceName.slice(0, 60) : null,
    detail: typeof value.detail === 'string' ? value.detail.slice(0, 160) : null
  }
}

function normalizeState(raw) {
  const base = defaultState()
  if (!raw || typeof raw !== 'object') {
    return base
  }
  const email = normalizeEmail(raw.authorizedEmail)
  base.authorizedEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
  const maxDevices = Number(raw.maxDevices)
  base.maxDevices =
    Number.isInteger(maxDevices) && maxDevices >= 1 && maxDevices <= MAX_DEVICES_LIMIT
      ? maxDevices
      : 1
  const seen = new Set()
  base.devices = Array.isArray(raw.devices)
    ? raw.devices.map(normalizeDevice).filter((device) => {
        if (!device || seen.has(device.id)) {
          return false
        }
        seen.add(device.id)
        return true
      })
    : []
  base.authHistory = Array.isArray(raw.authHistory)
    ? raw.authHistory.map(normalizeHistoryEntry).filter(Boolean).slice(-MAX_HISTORY)
    : []
  return base
}

export class SecurityStore {
  constructor({
    file = process.env.SAKER_POCKET_SECURITY_FILE || join(DATA_DIR, 'security.json'),
    seal = null,
    unseal = null,
    log = () => {}
  } = {}) {
    this.file = file
    this.seal = seal
    this.unseal = unseal
    this.log = log
    this.state = defaultState()
    this.saveChain = Promise.resolve()
    this.saveTimer = null
    this.loaded = false
  }

  async load() {
    let parsed
    try {
      const contents = await readFile(this.file, 'utf8')
      parsed = JSON.parse(contents)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.loaded = true
        return this.state
      }
      throw new Error('Não consegui ler o arquivo de segurança remota.')
    }
    if (parsed?.sealed === true) {
      if (typeof this.unseal !== 'function') {
        throw new Error('O arquivo de segurança remota está protegido pelo sistema operacional.')
      }
      const plaintext = await this.unseal(parsed.data)
      parsed = JSON.parse(plaintext)
    } else if (parsed?.sealed === false) {
      parsed = parsed.data
    }
    this.state = normalizeState(parsed)
    this.loaded = true
    return this.state
  }

  async save() {
    if (!this.loaded) {
      throw new Error('Arquivo de segurança remota não foi carregado.')
    }
    const snapshot = JSON.stringify(this.state)
    this.saveChain = this.saveChain
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        const payload =
          typeof this.seal === 'function'
            ? JSON.stringify({ sealed: true, data: await this.seal(snapshot) })
            : snapshot
        const temp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
        await writeFile(temp, `${payload}\n`, { encoding: 'utf8', mode: 0o600 })
        try {
          await chmod(temp, 0o600)
        } catch {
          // Windows uses user-profile ACLs instead of POSIX mode bits.
        }
        await rename(temp, this.file)
      })
    return this.saveChain
  }

  scheduleSave() {
    if (!this.loaded || this.saveTimer) {
      return
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.save().catch(() => {
        this.log('Não consegui salvar o estado de segurança remota.')
      })
    }, 250)
    this.saveTimer.unref?.()
  }
}
