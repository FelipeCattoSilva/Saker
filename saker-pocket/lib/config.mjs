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
export const ACCESS_FILE = envPath(
  'SAKER_POCKET_ACCESS_FILE',
  join(POCKET_ROOT, 'ACESSO-ATUAL.txt')
)

export const HELP_TEXT = `Saker Pocket

Uso:
  node saker-pocket/iniciar.mjs [opções]

Opções:
  --porta <n>, --port <n>     Porta local do Saker Pocket (padrão: 8787)
  --sem-tunel, --no-tunnel    Não abre o túnel HTTPS protegido do Cloudflare
  --allowed-email <e-mail>    E-mail autorizado no túnel protegido (também pode ser configurado no painel)
  --cloudflared <caminho>     Usa um cloudflared já instalado
  --novo-token                Revoga dispositivos e sessões e gera um novo pareamento
  --abrir-painel, --open      Abre o painel local com QR code no navegador deste PC
  --ajuda, --help             Mostra esta ajuda

O Saker precisa estar aberto neste PC. Deixe esta janela aberta enquanto usa o celular.
O servidor local escuta apenas em 127.0.0.1; o acesso remoto usa o túnel HTTPS protegido
com aprovação de novos dispositivos pelo PC. Para encerrar, pressione Ctrl+C.
`

function parsePort(value) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    throw new Error(`Porta inválida: ${value}. Use um número entre 1024 e 65535.`)
  }
  return parsed
}

function normalizeLoopbackHost(value) {
  const host = String(value ?? '')
    .trim()
    .toLowerCase()
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    return host === '::1' ? '127.0.0.1' : host
  }
  throw new Error('O servidor local do Saker Pocket agora escuta apenas em 127.0.0.1.')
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
    help: false,
    allowedEmail: null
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
        options.host = normalizeLoopbackHost(next())
        break
      case '--lan':
        throw new Error(
          'A exposição na rede local (--lan) foi desativada por segurança. Use o túnel HTTPS protegido.'
        )
      case '--no-tunnel':
      case '--sem-tunel':
      case '--sem-túnel':
        options.tunnel = false
        break
      case '--cloudflared':
        options.cloudflared = next()
        break
      case '--allowed-email':
      case '--email':
        options.allowedEmail = next().trim().toLowerCase()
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
