import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

const PRIMARY_METADATA_FILE = 'orca-runtime.json'
const ALT_METADATA_FILE = 'saker-runtime.json'
const CONNECT_TIMEOUT_MS = 2500

export class RuntimeUnavailableError extends Error {
  constructor(message = 'O Saker não está aberto neste PC.') {
    super(message)
    this.name = 'RuntimeUnavailableError'
    this.code = 'runtime_unavailable'
  }
}

function candidateMetadataFiles() {
  const files = []
  if (process.env.SAKER_RUNTIME_METADATA) {
    files.push(process.env.SAKER_RUNTIME_METADATA)
  }
  const dirs = []
  if (process.env.SAKER_USER_DATA) {
    dirs.push(process.env.SAKER_USER_DATA)
  }
  if (process.env.ORCA_USER_DATA) {
    dirs.push(process.env.ORCA_USER_DATA)
  }
  const home = homedir()
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    for (const name of ['Saker', 'orca', 'orca-dev']) {
      dirs.push(join(appData, name))
    }
  } else if (process.platform === 'darwin') {
    for (const name of ['Saker', 'orca', 'orca-dev']) {
      dirs.push(join(home, 'Library', 'Application Support', name))
    }
  } else {
    const configHome = process.env.XDG_CONFIG_HOME || join(home, '.config')
    for (const name of ['Saker', 'orca', 'orca-dev', 'saker', 'saker-dev']) {
      dirs.push(join(configHome, name))
    }
  }
  for (const dir of dirs) {
    for (const file of [PRIMARY_METADATA_FILE, ALT_METADATA_FILE]) {
      files.push(join(dir, file))
    }
  }
  return [...new Set(files)]
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function localTransport(metadata) {
  const transports = Array.isArray(metadata?.transports)
    ? metadata.transports
    : metadata?.transport
      ? [metadata.transport]
      : []
  return transports.find((entry) => entry?.kind === 'named-pipe' || entry?.kind === 'unix') ?? null
}

function readMetadataFile(file) {
  if (!existsSync(file)) {
    return null
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object') {
      return null
    }
    if (typeof parsed.pid !== 'number' || !isPidAlive(parsed.pid)) {
      return null
    }
    const transport = localTransport(parsed)
    if (!transport?.endpoint) {
      return null
    }
    return { file, metadata: parsed, endpoint: transport.endpoint }
  } catch {
    return null
  }
}

class RuntimeConnection {
  constructor({ endpoint, authToken, runtimeId, onClose }) {
    this.endpoint = endpoint
    this.authToken = authToken
    this.runtimeId = runtimeId
    this.onClose = onClose
    this.socket = null
    this.pending = new Map()
    this.closed = true
    this.queue = Promise.resolve()
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const socket = createConnection(this.endpoint)
      this.socket = socket
      let settled = false
      const timer = setTimeout(() => {
        if (settled) {
          return
        }
        settled = true
        socket.destroy()
        reject(new RuntimeUnavailableError('Tempo esgotado ao conectar no Saker.'))
      }, CONNECT_TIMEOUT_MS)
      socket.setEncoding('utf8')
      socket.once('connect', () => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        this.closed = false
        this.attach(socket)
        resolve()
      })
      socket.once('error', (error) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(new RuntimeUnavailableError(`Não consegui conectar no Saker: ${error.message}`))
        }
      })
    })
  }

  attach(socket) {
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (!line.trim()) {
          continue
        }
        let frame
        try {
          frame = JSON.parse(line)
        } catch {
          continue
        }
        if (!frame || typeof frame !== 'object' || typeof frame.id !== 'string') {
          continue
        }
        const entry = this.pending.get(frame.id)
        if (!entry) {
          continue
        }
        this.pending.delete(frame.id)
        clearTimeout(entry.timer)
        entry.resolve(frame)
      }
    })
    const handleClose = (reason) => {
      if (this.closed) {
        return
      }
      this.closed = true
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new RuntimeUnavailableError(reason))
      }
      this.pending.clear()
      this.onClose?.()
    }
    socket.on('close', () => handleClose('A conexão com o Saker foi encerrada.'))
    socket.on('error', () => handleClose('A conexão com o Saker falhou.'))
  }

  call(method, params, { timeoutMs = 15000 } = {}) {
    const run = () => this.send(method, params, timeoutMs)
    const result = this.queue.then(run, run)
    this.queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  send(method, params, timeoutMs) {
    if (this.closed || !this.socket) {
      return Promise.reject(new RuntimeUnavailableError())
    }
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          Object.assign(new Error(`Tempo esgotado em ${method}.`), { code: 'runtime_timeout' })
        )
      }, timeoutMs)
      this.pending.set(id, {
        timer,
        resolve: (frame) => {
          if (frame.ok === false) {
            const error = frame.error
            const code =
              typeof error === 'string'
                ? error
                : typeof error?.code === 'string'
                  ? error.code
                  : 'rpc_error'
            const message =
              typeof error === 'string'
                ? error
                : typeof error?.message === 'string'
                  ? error.message
                  : `O Saker recusou ${method}.`
            reject(Object.assign(new Error(message), { code, method }))
            return
          }
          resolve(frame.result)
        },
        reject
      })
      try {
        this.socket.write(`${JSON.stringify({ id, authToken: this.authToken, method, params })}\n`)
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new RuntimeUnavailableError(`Não consegui falar com o Saker: ${error.message}`))
      }
    })
  }

  close() {
    this.closed = true
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new RuntimeUnavailableError('Conexão com o Saker encerrada.'))
    }
    this.pending.clear()
    try {
      this.socket?.destroy()
    } catch {
      // ignore
    }
    this.socket = null
  }
}

export class SakerRuntimeClient {
  constructor({ log = () => {} } = {}) {
    this.log = log
    this.connection = null
    this.connecting = null
    this.metadataFile = null
    this.runtimeId = null
    this.lastConnectError = null
  }

  get connected() {
    return Boolean(this.connection && !this.connection.closed)
  }

  async ensureConnected() {
    if (this.connected) {
      return this.connection
    }
    if (this.connecting) {
      return this.connecting
    }
    this.connecting = this.connectFirstAvailable()
    try {
      return await this.connecting
    } finally {
      this.connecting = null
    }
  }

  async connectFirstAvailable() {
    this.dropConnection()
    const candidates = candidateMetadataFiles()
      .map(readMetadataFile)
      .filter((candidate) => candidate !== null)
    if (candidates.length === 0) {
      this.lastConnectError = 'O Saker não está aberto neste PC.'
      throw new RuntimeUnavailableError(this.lastConnectError)
    }
    let lastError = null
    for (const candidate of candidates) {
      const connection = new RuntimeConnection({
        endpoint: candidate.endpoint,
        authToken: candidate.metadata.authToken ?? null,
        runtimeId: candidate.metadata.runtimeId ?? null,
        onClose: () => {
          if (this.connection === connection) {
            this.connection = null
            this.runtimeId = null
          }
        }
      })
      try {
        await connection.connect()
        const status = await connection.call('status.get', {}, { timeoutMs: 2500 })
        if (
          candidate.metadata.runtimeId &&
          status?.runtimeId &&
          status.runtimeId !== candidate.metadata.runtimeId
        ) {
          connection.close()
          lastError = new RuntimeUnavailableError('O runtime do Saker mudou durante a conexão.')
          continue
        }
        this.connection = connection
        this.metadataFile = candidate.file
        this.runtimeId = status?.runtimeId ?? candidate.metadata.runtimeId ?? null
        this.lastConnectError = null
        this.log(`Saker conectado (${candidate.metadata.pid ?? 'runtime'}).`)
        return connection
      } catch (error) {
        connection.close()
        lastError = error instanceof Error ? error : new Error(String(error))
      }
    }
    this.lastConnectError =
      lastError?.message ?? 'Não consegui falar com o Saker. Verifique se o app está aberto.'
    throw new RuntimeUnavailableError(this.lastConnectError)
  }

  async call(method, params, options = {}) {
    const connection = await this.ensureConnected()
    return connection.call(method, params, options)
  }

  dropConnection() {
    if (this.connection) {
      const connection = this.connection
      this.connection = null
      this.runtimeId = null
      connection.close()
    }
  }

  close() {
    this.dropConnection()
  }
}
