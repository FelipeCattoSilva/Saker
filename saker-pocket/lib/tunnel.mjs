import { spawn, spawnSync } from 'node:child_process'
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
const MONITOR_INTERVAL_MS = 30_000
const MONITOR_FAILURE_LIMIT = 2
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const supportCache = new Map()

export function normalizeAllowedEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isValidAllowedEmail(value) {
  const email = normalizeAllowedEmail(value)
  return email.length > 0 && email.length <= 254 && EMAIL_PATTERN.test(email)
}

export function buildCloudflaredTunnelArgs(port, allowedEmail) {
  return [
    '--no-autoupdate',
    '--loglevel',
    'info',
    'tunnel',
    '--url',
    `http://127.0.0.1:${port}`,
    '--allowed-mail',
    normalizeAllowedEmail(allowedEmail)
  ]
}

export function cloudflaredSupportsAllowedMail(binary) {
  if (supportCache.has(binary)) {
    return supportCache.get(binary)
  }
  let supported = false
  try {
    const result = spawnSync(binary, ['tunnel', '--help'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 2 * 1024 * 1024
    })
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    supported = result.status === 0 && output.includes('--allowed-mail')
  } catch {
    supported = false
  }
  supportCache.set(binary, supported)
  return supported
}

export function sanitizeTunnelDetail(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '[endereço]')
    .replace(/\b\S+@\S+\b/g, '[e-mail]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)
}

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
  constructor({
    port,
    log = () => {},
    explicitPath = null,
    getAllowedEmail = null,
    allowedEmail = ''
  }) {
    this.port = port
    this.log = log
    this.explicitPath = explicitPath
    this.getAllowedEmail = getAllowedEmail ?? (() => allowedEmail)
    this.child = null
    this.stopping = false
    this.attempts = 0
    this.restartTimer = null
    this.startTimer = null
    this.monitorTimer = null
    this.monitorFailures = 0
    this.monitorIntervalMs = MONITOR_INTERVAL_MS
    this.listeners = new Set()
    this.status = {
      enabled: true,
      state: 'starting',
      url: null,
      error: null,
      attempt: 0,
      protected: false
    }
  }

  currentAllowedEmail() {
    return normalizeAllowedEmail(this.getAllowedEmail())
  }

  clearMonitor() {
    if (this.monitorTimer) {
      clearTimeout(this.monitorTimer)
      this.monitorTimer = null
    }
    this.monitorFailures = 0
  }

  startMonitor(url) {
    this.clearMonitor()
    const check = async () => {
      if (this.stopping || this.status.state !== 'running' || this.status.url !== url) {
        return
      }
      try {
        const base = /^https:\/\//i.test(url) ? url.replace(/\/+$/, '') : `https://${url}`
        await fetch(`${base}/api/health`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000)
        })
        if (this.status.url === url) {
          this.monitorFailures = 0
        }
      } catch {
        if (this.status.url === url && this.status.state === 'running') {
          this.monitorFailures += 1
          if (this.monitorFailures >= MONITOR_FAILURE_LIMIT) {
            const child = this.child
            this.child = null
            try {
              child?.kill()
            } catch {
              // ignore
            }
            this.handleFailure('O túnel perdeu a conexão com a Cloudflare.')
            return
          }
        }
      }
      if (this.stopping || this.status.state !== 'running' || this.status.url !== url) {
        return
      }
      this.monitorTimer = setTimeout(() => void check(), this.monitorIntervalMs)
      this.monitorTimer.unref?.()
    }
    this.monitorTimer = setTimeout(() => void check(), this.monitorIntervalMs)
    this.monitorTimer.unref?.()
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
    const allowedEmail = this.currentAllowedEmail()
    if (!isValidAllowedEmail(allowedEmail)) {
      this.setStatus({
        state: 'error',
        url: null,
        error:
          'Configure um e-mail autorizado nas configurações do Saker antes de abrir o túnel protegido.',
        protected: false
      })
      return
    }
    try {
      const binary = await ensureCloudflared({
        explicitPath: this.explicitPath,
        log: this.log
      })
      if (this.stopping) {
        return
      }
      if (!cloudflaredSupportsAllowedMail(binary)) {
        this.setStatus({
          state: 'error',
          url: null,
          error:
            'A versão instalada do cloudflared não suporta túnel Quick protegido com --allowed-mail. Atualize o cloudflared e tente novamente.',
          protected: false
        })
        return
      }
      this.spawnCloudflared(binary, allowedEmail)
    } catch (error) {
      this.setStatus({
        state: 'error',
        url: null,
        error: error instanceof Error ? error.message : String(error),
        protected: false
      })
    }
  }

  spawnCloudflared(binary, allowedEmail) {
    this.attempts += 1
    this.setStatus({
      state: 'starting',
      url: null,
      error: null,
      attempt: this.attempts,
      protected: true
    })
    mkdirSync(DATA_DIR, { recursive: true })
    let child
    try {
      child = spawn(binary, buildCloudflaredTunnelArgs(this.port, allowedEmail), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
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
          if (url !== this.status.url && this.child === child) {
            this.setStatus({
              state: 'running',
              url,
              error: null,
              protected: true,
              attempt: this.status.attempt
            })
            this.startMonitor(url)
          }
          continue
        }
        found = true
        this.clearStartTimer()
        this.attempts = 0
        this.setStatus({
          state: 'running',
          url,
          error: null,
          protected: true,
          attempt: this.status.attempt
        })
        this.startMonitor(url)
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
      const detail = sanitizeTunnelDetail(
        [...stderrBuffer.trim().split('\n'), ...stdoutBuffer.trim().split('\n')]
          .filter(Boolean)
          .slice(-2)
          .join(' ')
      )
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
    this.clearMonitor()
    if (this.stopping) {
      return
    }
    this.child = null
    const safeMessage = sanitizeTunnelDetail(message)
    if (this.attempts < 1) {
      this.attempts = 1
    }
    if (this.attempts >= MAX_ATTEMPTS) {
      this.setStatus({ state: 'error', url: null, error: safeMessage, protected: false })
      return
    }
    const delayMs = Math.min(30000, 2500 * this.attempts)
    this.setStatus({
      state: 'starting',
      url: null,
      error: `${safeMessage} Tentando de novo em ${Math.round(delayMs / 1000)}s...`,
      protected: true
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
    this.clearMonitor()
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
    this.setStatus({ state: 'stopped', url: null, error: null, protected: false })
  }
}
