import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'

function envPath(name, fallback) {
  const raw = process.env[name]
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : fallback
}

const LIB_DIR = import.meta.dirname
export const POCKET_ROOT = join(LIB_DIR, '..')
export const PUBLIC_DIR = join(POCKET_ROOT, 'public')
export const DATA_DIR = envPath('SAKER_POCKET_DATA_DIR', join(POCKET_ROOT, 'dados'))
export const BIN_DIR = envPath('SAKER_POCKET_BIN_DIR', join(POCKET_ROOT, 'bin'))
export const CONFIG_FILE = join(DATA_DIR, 'config.json')
export const ACCESS_FILE = envPath(
  'SAKER_POCKET_ACCESS_FILE',
  join(POCKET_ROOT, 'ACESSO-ATUAL.txt')
)

export const HELP_TEXT = `Saker Pocket

Uso:
  node saker-pocket/iniciar.mjs [opções]

Opções:
  --porta <n>, --port <n>     Porta local do Saker Pocket (padrão: 8787)
  --host <ip>                 Interface local (padrão: 127.0.0.1)
  --lan                       Também aceita celulares na mesma rede Wi-Fi (usa 0.0.0.0)
  --sem-tunel, --no-tunnel    Não abre o túnel HTTPS do Cloudflare
  --cloudflared <caminho>     Usa um cloudflared já instalado
  --novo-token                Gera um novo código de acesso e invalida links antigos
  --abrir-painel, --open      Abre o painel com QR code no navegador deste PC
  --ajuda, --help             Mostra esta ajuda

O Saker precisa estar aberto neste PC. Deixe esta janela aberta enquanto usa o celular.
Para encerrar, pressione Ctrl+C.
`

function parsePort(value) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    throw new Error(`Porta inválida: ${value}. Use um número entre 1024 e 65535.`)
  }
  return parsed
}

export function parseArgs(argv) {
  const options = {
    port: process.env.SAKER_POCKET_PORT ? parsePort(process.env.SAKER_POCKET_PORT) : 8787,
    portExplicit: false,
    host: '127.0.0.1',
    lan: false,
    tunnel: true,
    cloudflared: null,
    rotateToken: false,
    openPanel: false,
    help: false
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Falta um valor para ${arg}.`)
      }
      index += 1
      return value
    }
    switch (arg) {
      case '--help':
      case '-h':
      case '--ajuda':
        options.help = true
        break
      case '--port':
      case '--porta':
        options.port = parsePort(next())
        options.portExplicit = true
        break
      case '--host':
      case '--bind':
        options.host = next()
        break
      case '--lan':
        options.lan = true
        options.host = '0.0.0.0'
        break
      case '--no-tunnel':
      case '--sem-tunel':
      case '--sem-túnel':
        options.tunnel = false
        break
      case '--cloudflared':
        options.cloudflared = next()
        break
      case '--novo-token':
      case '--new-token':
        options.rotateToken = true
        break
      case '--open':
      case '--abrir-painel':
        options.openPanel = true
        break
      default:
        throw new Error(`Opção desconhecida: ${arg}. Use --ajuda para ver as opções.`)
    }
  }
  return options
}

export function loadToken({ rotate = false } = {}) {
  mkdirSync(DATA_DIR, { recursive: true })
  let config = null
  if (!rotate && existsSync(CONFIG_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
      if (typeof parsed?.token === 'string' && /^[a-f0-9]{32,128}$/i.test(parsed.token)) {
        config = parsed
      }
    } catch {
      config = null
    }
  }
  if (!config) {
    config = {
      token: randomBytes(32).toString('hex'),
      createdAt: new Date().toISOString()
    }
    writeFileSync(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  }
  return config.token
}

function isPrivateIPv4(address) {
  return (
    address.startsWith('192.168.') ||
    address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(address)
  )
}

export function getLanAddresses() {
  const addresses = []
  const interfaces = networkInterfaces()
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) {
        continue
      }
      if (addresses.includes(entry.address)) {
        continue
      }
      addresses.push(entry.address)
    }
  }
  addresses.sort((a, b) => {
    if (isPrivateIPv4(a) !== isPrivateIPv4(b)) {
      return isPrivateIPv4(a) ? -1 : 1
    }
    return a.localeCompare(b)
  })
  return addresses
}
