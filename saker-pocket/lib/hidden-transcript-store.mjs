import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATA_DIR } from './config.mjs'
import { PocketError } from './pocket-error.mjs'

const HIDDEN_FILE = join(DATA_DIR, 'transcricoes-ocultas.json')
const HANDLE_PATTERN = /^[A-Za-z0-9_-]{1,160}$/
const MAX_MESSAGE_ID_LENGTH = 300

export class HiddenTranscriptStore {
  constructor({ file = HIDDEN_FILE, log = () => {} } = {}) {
    this.file = file
    this.log = log
    this.loaded = false
    this.byHandle = new Map()
  }

  validateHandle(handle) {
    if (typeof handle !== 'string' || !HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
  }

  normalizeMessageId(messageId) {
    const value = typeof messageId === 'string' ? messageId.trim() : ''
    if (!value || value.length > MAX_MESSAGE_ID_LENGTH) {
      throw new PocketError(400, 'invalid_message_id', 'Mensagem inválida.')
    }
    return value
  }

  load() {
    if (this.loaded) {
      return
    }
    this.loaded = true
    if (!existsSync(this.file)) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      const hidden = parsed?.hidden
      if (!hidden || typeof hidden !== 'object' || Array.isArray(hidden)) {
        return
      }
      for (const [handle, ids] of Object.entries(hidden)) {
        if (!HANDLE_PATTERN.test(handle) || !Array.isArray(ids)) {
          continue
        }
        const set = new Set()
        for (const id of ids) {
          if (typeof id === 'string' && id.length > 0 && id.length <= MAX_MESSAGE_ID_LENGTH) {
            set.add(id)
          }
        }
        if (set.size > 0) {
          this.byHandle.set(handle, set)
        }
      }
    } catch (error) {
      this.log(
        `Não consegui ler as mensagens ocultas do Saker Pocket: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  hiddenFor(handle) {
    this.validateHandle(handle)
    this.load()
    return new Set(this.byHandle.get(handle) ?? [])
  }

  hide(handle, messageId) {
    this.validateHandle(handle)
    const id = this.normalizeMessageId(messageId)
    this.load()
    const existing = this.byHandle.get(handle) ?? new Set()
    if (existing.has(id)) {
      return { messageId: id, alreadyHidden: true, count: existing.size }
    }
    const next = new Set(existing)
    next.add(id)
    this.byHandle.set(handle, next)
    this.persist()
    return { messageId: id, alreadyHidden: false, count: next.size }
  }

  persist() {
    mkdirSync(dirname(this.file), { recursive: true })
    const hidden = {}
    for (const [handle, ids] of this.byHandle) {
      if (ids.size > 0) {
        hidden[handle] = [...ids]
      }
    }
    const payload = `${JSON.stringify({ version: 1, hidden }, null, 2)}\n`
    const tempFile = `${this.file}.${process.pid}.tmp`
    writeFileSync(tempFile, payload)
    renameSync(tempFile, this.file)
  }
}
