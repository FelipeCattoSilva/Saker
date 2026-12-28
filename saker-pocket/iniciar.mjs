import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { ACCESS_FILE, HELP_TEXT, parseArgs } from './lib/config.mjs'
import { SakerChatActions } from './lib/chat-actions.mjs'
import { RemoteSecurity } from './lib/remote-security.mjs'
import { SakerRuntimeClient } from './lib/runtime-client.mjs'
import { SakerStateService } from './lib/state.mjs'
import { QuickTunnel } from './lib/tunnel.mjs'
import { createWebServer } from './lib/web-server.mjs'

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

  const security = new RemoteSecurity({ log })
  await security.whenReady()
  if (options.allowedEmail) {
    try {
      await security.updateSettings({ authorizedEmail: options.allowedEmail })
      log('E-mail autorizado do túnel protegido atualizado.')
    } catch (error) {
      console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
      return
    }
  }
  if (options.rotateToken) {
    await security.emergencyLock()
    log('Dispositivos e sessões revogados. Um novo pareamento será necessário.')
  }

  const runtime = new SakerRuntimeClient({ log })
  const stateService = new SakerStateService(runtime, { log })
  const chatActions = new SakerChatActions(stateService, runtime)
  let tunnel = null
  let closing = false

  const web = createWebServer({
    stateService,
    chatActions,
    security,
    options,
    getTunnel: () => tunnel,
    log,
    startedAt: Date.now()
  })

  const localBase = () => `http://127.0.0.1:${web.port}`
  const panelUrl = () => `${localBase()}/painel`

  const writeAccessFile = (sakerStatus) => {
    const tunnelStatus = tunnel
      ? tunnel.status
      : { enabled: false, state: 'disabled', url: null, error: null }
    const tunnelLine =
      tunnelStatus.state === 'running'
        ? 'Túnel HTTPS protegido ativo. Escaneie o QR code no painel local e aprove o dispositivo no PC.'
        : tunnelStatus.state === 'disabled'
          ? 'Túnel desativado (--sem-tunel). Use apenas o painel local neste PC.'
          : tunnelStatus.state === 'error'
            ? `Túnel indisponível: ${tunnelStatus.error ?? 'erro desconhecido'}`
            : 'Aguardando o túnel HTTPS protegido iniciar...'
    const lines = [
      'Saker Pocket — acesso atual',
      `Atualizado em: ${formatTimestamp()}`,
      '',
      'Painel local com QR code neste PC:',
      panelUrl(),
      '',
      tunnelLine,
      `Saker: ${sakerStatus}`,
      '',
      'Deixe a janela do Saker Pocket aberta enquanto usa o celular.',
      'Novos dispositivos precisam de aprovação no painel do PC. O QR code é temporário.'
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
    console.log(`  Painel local com QR code:  ${panelUrl()}`)
    console.log(`  Saker:                     ${sakerStatus}`)
    console.log('  Rede local (Wi-Fi):        desativada (somente 127.0.0.1)')
    if (options.tunnel) {
      console.log('  Túnel HTTPS protegido:     iniciando')
    } else {
      console.log('  Túnel HTTPS protegido:     desativado (--sem-tunel)')
    }
    console.log('')
    console.log('  Deixe esta janela aberta. Para encerrar, pressione Ctrl+C.')
    console.log('')
  }

  const onTunnelChange = (status) => {
    if (closing) {
      return
    }
    void web.syncTunnelOrigin()
    if (status.state === 'running') {
      writeAccessFile('consulte o painel')
      console.log('  Túnel HTTPS protegido ativo. Escaneie o QR code no painel local neste PC.')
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
      explicitPath: options.cloudflared,
      getAllowedEmail: () => security.getPublicSummary().authorizedEmail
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
