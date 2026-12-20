import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { ACCESS_FILE, getLanAddresses, HELP_TEXT, loadToken, parseArgs } from './lib/config.mjs'
import { SakerChatActions } from './lib/chat-actions.mjs'
import { SakerRuntimeClient } from './lib/runtime-client.mjs'
import { SakerStateService } from './lib/state.mjs'
import { QuickTunnel } from './lib/tunnel.mjs'
import { createWebServer, generateTerminalQr } from './lib/web-server.mjs'

const log = (message) => console.log(message)

function openInBrowser(url) {
  if (process.env.SAKER_POCKET_NO_OPEN === '1') {
    return
  }
  const command =
    process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', () => {})
    child.unref()
  } catch {
    // O endereço também aparece no terminal.
  }
}

function formatTimestamp(date = new Date()) {
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

async function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
    return
  }
  if (options.help) {
    console.log(HELP_TEXT)
    return
  }

  const token = loadToken({ rotate: options.rotateToken })
  if (options.rotateToken) {
    log('Novo código de acesso gerado. Links antigos não funcionam mais.')
  }

  const runtime = new SakerRuntimeClient({ log })
  const stateService = new SakerStateService(runtime, { log })
  const chatActions = new SakerChatActions(stateService, runtime)
  let tunnel = null
  let closing = false
  let printedTerminalQrFor = null

  const web = createWebServer({
    stateService,
    chatActions,
    token,
    options,
    getTunnel: () => tunnel,
    log,
    startedAt: Date.now()
  })

  const localBase = () => {
    const host = options.host === '0.0.0.0' || options.host === '::' ? '127.0.0.1' : options.host
    return `http://${host}:${web.port}`
  }
  const panelUrl = () => `${localBase()}/painel#t=${token}`

  const writeAccessFile = (sakerStatus) => {
    const tunnelStatus = tunnel
      ? tunnel.status
      : { enabled: false, state: 'disabled', url: null, error: null }
    const publicUrl = tunnelStatus.state === 'running' ? tunnelStatus.url : null
    const withToken = (base) => `${base}/#t=${token}`
    const localLink = withToken(localBase())
    const lanLinks = options.lan
      ? getLanAddresses().map((address) => withToken(`http://${address}:${web.port}`))
      : []
    const tunnelLine = publicUrl
      ? withToken(publicUrl)
      : tunnelStatus.state === 'disabled'
        ? 'Túnel desativado (--sem-tunel). Use o link Wi-Fi com --lan, ou o painel no PC.'
        : tunnelStatus.state === 'error'
          ? `Túnel indisponível: ${tunnelStatus.error ?? 'erro desconhecido'}`
          : 'Aguardando o túnel HTTPS iniciar...'
    const lines = [
      'Saker Pocket — acesso atual',
      `Atualizado em: ${formatTimestamp()}`,
      '',
      'Link para abrir no celular:',
      tunnelLine,
      '',
      ...(lanLinks.length > 0
        ? ['Na mesma rede Wi-Fi:', ...lanLinks.map((link) => `  ${link}`), '']
        : []),
      'Painel com QR code neste PC:',
      panelUrl(),
      '',
      'Neste PC:',
      localLink,
      `Saker: ${sakerStatus}`,
      '',
      'Deixe a janela do Saker Pocket aberta enquanto usa o celular.',
      'O link do túnel muda cada vez que o Saker Pocket é iniciado.',
      'Este link é secreto: quem tiver acesso a ele pode ler e enviar mensagens nos seus chats.'
    ]
    try {
      writeFileSync(ACCESS_FILE, `${lines.join('\n')}\n`)
    } catch {
      // ignora falha de escrita do arquivo auxiliar
    }
  }

  const announceReady = async () => {
    const state = await stateService.getState({ maxAgeMs: 0 })
    const sakerStatus = state.connected
      ? `conectado — ${state.sessionCount} chat(s) em ${state.projectCount} projeto(s)`
      : `não encontrado — ${state.error ?? 'abra o app Saker neste PC'}`
    writeAccessFile(sakerStatus)

    console.log('')
    console.log('  Saker Pocket')
    console.log('  Seus projetos e chats do Saker no celular.')
    console.log('')
    console.log(`  Painel com QR code:  ${panelUrl()}`)
    console.log(`  Saker:               ${sakerStatus}`)
    if (!options.lan && (options.host === '127.0.0.1' || options.host === 'localhost')) {
      console.log('  Wi-Fi (mesma rede):  desativado (use --lan se quiser liberar na rede local)')
    }
    if (options.tunnel) {
      console.log('  Túnel HTTPS:         iniciando (o link do celular aparece em instantes)')
    } else {
      console.log('  Túnel HTTPS:         desativado (--sem-tunel)')
    }
    console.log('')
    console.log('  Deixe esta janela aberta. Para encerrar, pressione Ctrl+C.')
    console.log('')
  }

  const onTunnelChange = (status) => {
    if (closing) {
      return
    }
    if (status.state === 'running' && status.url) {
      const phoneUrl = `${status.url}/#t=${token}`
      writeAccessFile('consulte o painel')
      if (printedTerminalQrFor !== status.url) {
        printedTerminalQrFor = status.url
        console.log('')
        console.log('  Túnel ativo! Link para abrir no celular:')
        console.log(`  ${phoneUrl}`)
        console.log('')
        void generateTerminalQr(phoneUrl).then((qr) => {
          if (qr && !closing) {
            console.log(qr)
          }
        })
      }
    } else if (status.state === 'error') {
      writeAccessFile('consulte o painel')
      console.log(`  Túnel HTTPS indisponível: ${status.error ?? 'erro desconhecido'}`)
    } else if (status.state === 'starting' && status.error) {
      console.log(`  Túnel: ${status.error}`)
    }
  }

  try {
    await web.listen()
  } catch (error) {
    console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`)
    runtime.close()
    process.exitCode = 1
    return
  }

  if (options.tunnel) {
    tunnel = new QuickTunnel({
      port: web.port,
      log,
      explicitPath: options.cloudflared
    })
    tunnel.onChange(onTunnelChange)
  }

  await announceReady()
  if (options.openPanel) {
    openInBrowser(panelUrl())
  }
  if (tunnel) {
    void tunnel.start()
  }

  const shutdown = async () => {
    if (closing) {
      return
    }
    closing = true
    console.log('\nEncerrando Saker Pocket...')
    try {
      await tunnel?.stop()
    } catch {
      // ignora erro ao encerrar túnel
    }
    try {
      await web.close()
    } catch {
      // ignora erro ao encerrar servidor
    }
    runtime.close()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
  process.on('SIGHUP', () => void shutdown())
  process.on('uncaughtException', (error) => {
    console.error('Erro inesperado no Saker Pocket:', error)
  })
  process.on('unhandledRejection', (error) => {
    console.error('Erro inesperado no Saker Pocket:', error)
  })
}

void main()
