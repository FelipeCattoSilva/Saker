import { spawn } from 'node:child_process'
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BIN_DIR, DATA_DIR } from './config.mjs'

const DOWNLOAD_BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download/'
const URL_PATTERN = /https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com/gi
const START_TIMEOUT_MS = 35000
const MAX_ATTEMPTS = 5

function cloudflaredAsset() {
  const { platform, arch } = process
  if (platform === 'win32') {
    if (arch === 'arm64') {
      return { name: 'cloudflared-windows-arm64.exe', binary: 'cloudflared.exe' }
    }
    if (arch === 'ia32') {
      return { name: 'cloudflared-windows-386.exe', binary: 'cloudflared.exe' }
    }
    return { name: 'cloudflared-windows-amd64.exe', binary: 'cloudflared.exe' }
  }
  if (platform === 'darwin') {
    return {
      name: arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz',
      binary: 'cloudflared',
      archive: true
    }
  }
  if (platform === 'linux') {
    const archName = arch === 'arm64' ? 'arm64' : arch === 'arm' ? 'arm' : 'amd64'
    return { name: `cloudflared-linux-${archName}`, binary: 'cloudflared' }
  }
  throw new Error(`Plataforma não suportada para o túnel automático: ${platform}/${arch}.`)
}

export async function ensureCloudflared({ explicitPath = null, log = () => {} } = {}) {
  const envPath = process.env.SAKER_POCKET_CLOUDFLARED
  for (const candidate of [explicitPath, envPath]) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }
  const asset = cloudflaredAsset()
  if (asset.archive) {
    throw new Error(
      'Neste sistema, instale o cloudflared manualmente e rode com --cloudflared <caminho>.'
    )
  }
  const target = join(BIN_DIR, asset.binary)
  if (existsSync(target) && statSync(target).size > 1_000_000) {
    return target
  }
  log('Baixando o túnel HTTPS (cloudflared) pela primeira vez...')
  mkdirSync(BIN_DIR, { recursive: true })
  const response = await fetch(`${DOWNLOAD_BASE}${asset.name}`, { redirect: 'follow' })
  if (!response.ok || !response.body) {
    throw new Error(`Download do cloudflared falhou (HTTP ${response.status}).`)
  }
  const temp = `${target}.download`
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp))
    if (process.platform !== 'win32') {
      chmodSync(temp, 0o755)
    }
    if (existsSync(target)) {
      unlinkSync(target)
    }
    renameSync(temp, target)
  } catch (error) {
    try {
      if (existsSync(temp)) {
        unlinkSync(temp)
      }
    } catch {
      // ignore
    }
    throw error
  }
  log('cloudflared pronto.')
  return target
}

export class QuickTunnel {
  constructor({ port, log = () => {}, explicitPath = null }) {
    this.port = port
    this.log = log
    this.explicitPath = explicitPath
    this.child = null
    this.stopping = false
    this.attempts = 0
    this.restartTimer = null
    this.startTimer = null
    this.listeners = new Set()
    this.status = {
      enabled: true,
      state: 'starting',
      url: null,
      error: null,
      attempt: 0
    }
  }

  onChange(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setStatus(patch) {
    this.status = { ...this.status, ...patch }
    for (const listener of this.listeners) {
      try {
        listener(this.status)
      } catch {
        // ignore listener errors
      }
    }
  }

  start() {
    if (process.env.SAKER_POCKET_CLOUDFLARED_DISABLED === '1') {
      return Promise.resolve()
    }
    return this.launch()
  }

  async launch() {
    this.stopping = false
    try {
      const binary = await ensureCloudflared({
        explicitPath: this.explicitPath,
        log: this.log
      })
      if (this.stopping) {
        return
      }
      this.spawnCloudflared(binary)
    } catch (error) {
      this.setStatus({
        state: 'error',
        url: null,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  spawnCloudflared(binary) {
    this.attempts += 1
    this.setStatus({
      state: 'starting',
      url: null,
      error: null,
      attempt: this.attempts
    })
    mkdirSync(DATA_DIR, { recursive: true })
    let child
    try {
      child = spawn(
        binary,
        ['--no-autoupdate', 'tunnel', '--url', `http://127.0.0.1:${this.port}`],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        }
      )
    } catch (error) {
      this.handleFailure(error instanceof Error ? error.message : String(error))
      return
    }
    this.child = child
    let found = false
    let stdoutBuffer = ''
    let stderrBuffer = ''
    const scan = (chunk, which) => {
      const text = chunk.toString('utf8')
      if (which === 'err') {
        stderrBuffer = `${stderrBuffer}${text}`.slice(-4000)
      } else {
        stdoutBuffer = `${stdoutBuffer}${text}`.slice(-4000)
      }
      const matches = text.match(URL_PATTERN)
      if (!matches) {
        return
      }
      for (const match of matches) {
        const url = match.toLowerCase()
        if (found) {
          continue
        }
        found = true
        this.clearStartTimer()
        this.attempts = 0
        this.setStatus({ state: 'running', url, error: null, attempt: this.status.attempt })
      }
    }
    child.stdout?.on('data', (chunk) => scan(chunk, 'out'))
    child.stderr?.on('data', (chunk) => scan(chunk, 'err'))
    child.once('error', (error) => {
      if (this.stopping) {
        return
      }
      this.handleFailure(error.message)
    })
    child.once('exit', (code, signal) => {
      if (this.stopping || this.child !== child) {
        return
      }
      this.child = null
      this.clearStartTimer()
      const detail = [...stderrBuffer.trim().split('\n'), ...stdoutBuffer.trim().split('\n')]
        .filter(Boolean)
        .slice(-2)
        .join(' ')
        .replace(/\s+/g, ' ')
        .slice(0, 220)
      this.handleFailure(
        `cloudflared encerrou (${code ?? signal ?? 'sem código'})${detail ? `: ${detail}` : ''}`
      )
    })
    this.startTimer = setTimeout(() => {
      if (found || this.stopping || this.child !== child) {
        return
      }
      try {
        child.kill()
      } catch {
        // ignore
      }
      this.handleFailure('O túnel não respondeu a tempo.')
    }, START_TIMEOUT_MS)
  }

  clearStartTimer() {
    if (this.startTimer) {
      clearTimeout(this.startTimer)
      this.startTimer = null
    }
  }

  handleFailure(message) {
    this.clearStartTimer()
    if (this.stopping) {
      return
    }
    this.child = null
    if (this.attempts >= MAX_ATTEMPTS) {
      this.setStatus({ state: 'error', url: null, error: message })
      return
    }
    const delayMs = Math.min(30000, 2500 * this.attempts)
    this.setStatus({
      state: 'starting',
      url: null,
      error: `${message} Tentando de novo em ${Math.round(delayMs / 1000)}s...`
    })
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (this.stopping) {
        return
      }
      this.launch()
    }, delayMs)
  }

  async stop() {
    this.stopping = true
    this.clearStartTimer()
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    const child = this.child
    this.child = null
    if (child) {
      try {
        child.kill()
      } catch {
        // ignore
      }
    }
    this.setStatus({ state: 'stopped', url: null, error: null })
  }
}
