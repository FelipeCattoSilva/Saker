import { ApiError, apiRequest } from './api.js'

const COPY_ICON =
  '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'
const CHECK_ICON =
  '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'

const root = document.getElementById('painel-root')
const panelState = {
  latestInfo: null,
  pollTimer: null,
  stopped: false,
  actionBusy: false
}

function headerHtml() {
  return `
    <header class="panel-header">
      <img class="brand-icon" src="/icons/icon-192.png" alt="" />
      <div class="panel-header-text">
        <h1 class="panel-title">Saker Pocket</h1>
        <p class="panel-subtitle">Seus projetos e chats do Saker no celular</p>
      </div>
      <span class="status-pill" id="panel-top-pill">
        <span class="status-dot" id="panel-top-dot" data-tone="idle"></span>
        <span id="panel-top-text">Atualizando</span>
      </span>
    </header>`
}

function renderMessage(title, message) {
  root.innerHTML = `${headerHtml()}
    <div class="panel-card">
      <p class="panel-error"></p>
      <p class="panel-warning"></p>
    </div>`
  root.querySelector('.panel-error').textContent = title
  root.querySelector('.panel-warning').textContent = message
}

function renderSkeleton() {
  root.innerHTML = `${headerHtml()}
    <div class="panel-card">
      <div class="panel-qr-wrap" id="panel-qr-wrap">
        <img id="panel-qr" alt="QR code temporário para parear o celular" hidden />
        <div class="panel-qr-placeholder" id="panel-qr-placeholder">
          <span class="spinner"></span>
          <span>Carregando…</span>
        </div>
      </div>
      <div>
        <p class="panel-section-label" id="panel-primary-label">QR code temporário de pareamento</p>
        <div class="panel-link-row">
          <input id="panel-primary-input" class="panel-link-input" readonly aria-label="Link temporário de pareamento" />
          <button type="button" class="panel-copy-button" id="panel-copy-primary" data-copy-target="panel-primary-input">
            ${COPY_ICON}<span>Copiar</span>
          </button>
        </div>
      </div>
      <p class="panel-warning" id="panel-primary-warning"></p>
    </div>
    <div class="panel-card" id="panel-pairing-card" hidden>
      <p class="panel-section-label">Novo dispositivo aguardando aprovação</p>
      <p class="panel-warning">Confira se o código exibido no celular é exatamente este antes de aprovar.</p>
      <div class="panel-approval-code" id="panel-pairing-code"></div>
      <p class="panel-muted" id="panel-pairing-device"></p>
      <div class="panel-actions">
        <button type="button" class="primary-button" data-panel-action="approve-pairing">Aprovar dispositivo</button>
        <button type="button" class="panel-copy-button" data-panel-action="reject-pairing">Rejeitar</button>
      </div>
      <p class="panel-error" id="panel-pairing-error" role="alert" hidden></p>
    </div>
    <div class="panel-card" id="panel-settings-card">
      <p class="panel-section-label">E-mail autorizado no túnel protegido</p>
      <p class="panel-muted">A Cloudflare exige login com este e-mail antes de chegar ao servidor. O pareamento do aparelho continua obrigatório.</p>
      <div class="panel-link-row">
        <input id="panel-email-input" class="panel-link-input" type="email" inputmode="email" autocomplete="email" placeholder="seu@email.com" aria-label="E-mail autorizado" />
        <button type="button" class="panel-copy-button" id="panel-save-email">Salvar</button>
      </div>
      <p class="panel-muted" id="panel-settings-status" role="status"></p>
    </div>
    <div class="panel-card">
      <p class="panel-section-label">Como usar</p>
      <ol class="panel-steps">
        <li>Configure o e-mail autorizado e escaneie o QR code temporário com a câmera do celular.</li>
        <li>Confira no celular se o código exibido é o mesmo deste painel e aprove o dispositivo aqui.</li>
        <li>No celular, use “Adicionar à tela inicial” para abrir o Saker como um app.</li>
      </ol>
    </div>
    <div class="panel-card">
      <p class="panel-section-label">Status</p>
      <div class="panel-status-grid">
        <div class="panel-status-item">
          <span class="label">Saker</span>
          <span class="value">
            <span class="status-dot" id="panel-saker-dot" data-tone="idle"></span>
            <span id="panel-saker-value">…</span>
          </span>
        </div>
        <div class="panel-status-item">
          <span class="label">Túnel HTTPS</span>
          <span class="value">
            <span class="status-dot" id="panel-tunnel-dot" data-tone="idle"></span>
            <span id="panel-tunnel-value">…</span>
          </span>
        </div>
      </div>
      <p class="panel-muted" id="panel-detail-text"></p>
    </div>
    <p class="panel-muted" id="panel-footnote">
      O QR code é temporário, de uso único e só autoriza um dispositivo após aprovação neste painel.
      O endereço do túnel muda quando o Saker Pocket é reiniciado; nesse caso será necessário parear de novo.
      Este painel só funciona neste computador.
    </p>`
}

function setText(id, text) {
  const element = document.getElementById(id)
  if (element && element.textContent !== text) {
    element.textContent = text
  }
}

function setDot(id, tone) {
  const element = document.getElementById(id)
  if (element && element.dataset.tone !== tone) {
    element.dataset.tone = tone
  }
}

function updatePairingCard(pending) {
  const card = document.getElementById('panel-pairing-card')
  if (!card) {
    return
  }
  if (!pending) {
    card.hidden = true
    return
  }
  card.hidden = false
  setText('panel-pairing-code', pending.verificationCode)
  const device = document.getElementById('panel-pairing-device')
  if (device) {
    device.textContent = `${pending.deviceName} · pedido às ${new Date(pending.requestedAt).toLocaleTimeString('pt-BR')}`
  }
  const approve = card.querySelector('[data-panel-action="approve-pairing"]')
  const reject = card.querySelector('[data-panel-action="reject-pairing"]')
  if (approve) {
    approve.dataset.requestId = pending.id
    approve.disabled = panelState.actionBusy
  }
  if (reject) {
    reject.dataset.requestId = pending.id
    reject.disabled = panelState.actionBusy
  }
}

function updateSettingsCard(info) {
  const security = info.security ?? {}
  const email = typeof security.authorizedEmail === 'string' ? security.authorizedEmail : ''
  const input = document.getElementById('panel-email-input')
  if (input && document.activeElement !== input && input.value !== email) {
    input.value = email
  }
  const status = document.getElementById('panel-settings-status')
  if (status && document.activeElement !== input) {
    status.textContent = email
      ? `E-mail autorizado: ${email}`
      : 'Configure um e-mail para abrir o túnel protegido. Sem ele, o túnel não inicia.'
  }
}

function updatePanel(info) {
  panelState.latestInfo = info
  const publicLink = info.links?.public ?? null
  const tunnel = info.tunnel ?? { enabled: false, state: 'disabled', error: null }
  const saker = info.saker ?? { connected: false, error: null, sessionCount: 0, projectCount: 0 }
  const security = info.security ?? {}
  const pending = Array.isArray(security.pendingPairings)
    ? (security.pendingPairings[0] ?? null)
    : null
  const limitReached =
    typeof security.deviceCount === 'number' &&
    typeof security.maxDevices === 'number' &&
    security.deviceCount >= security.maxDevices

  const qr = document.getElementById('panel-qr')
  const placeholder = document.getElementById('panel-qr-placeholder')
  if (qr && placeholder) {
    const wrap = document.getElementById('panel-qr-wrap')
    if (publicLink && info.qrDataUrl) {
      if (qr.dataset.src !== info.qrDataUrl) {
        qr.src = info.qrDataUrl
        qr.dataset.src = info.qrDataUrl
      }
      if (wrap) {
        wrap.dataset.empty = 'false'
      }
      qr.hidden = false
      placeholder.hidden = true
    } else {
      if (wrap) {
        wrap.dataset.empty = 'true'
      }
      qr.hidden = true
      placeholder.hidden = false
      placeholder.innerHTML = ''
      const spinner = document.createElement('span')
      const text = document.createElement('span')
      if (tunnel.state === 'starting' || tunnel.state === 'running') {
        let message = 'Gerando QR code temporário…'
        if (pending) {
          message = 'Aguardando aprovação do novo dispositivo neste painel.'
        } else if (limitReached) {
          message =
            'Limite de dispositivos atingido. Revogue um dispositivo no Saker antes de parear outro.'
        }
        if (tunnel.state === 'starting' && tunnel.error) {
          text.textContent = tunnel.error
        } else {
          if (tunnel.state === 'starting') {
            spinner.className = 'spinner'
          }
          text.textContent = message
        }
        placeholder.removeAttribute('data-tone')
        placeholder.append(spinner, text)
      } else if (tunnel.state === 'error') {
        placeholder.dataset.tone = 'error'
        text.textContent = `Túnel indisponível: ${tunnel.error ?? 'erro desconhecido'}.`
        placeholder.append(text)
      } else {
        placeholder.removeAttribute('data-tone')
        text.textContent = 'Túnel desativado. Este painel local continua disponível neste PC.'
        placeholder.append(text)
      }
    }
  }

  const primaryInput = document.getElementById('panel-primary-input')
  if (primaryInput && primaryInput.value !== (publicLink ?? '')) {
    primaryInput.value = publicLink ?? ''
  }
  setText(
    'panel-primary-label',
    publicLink ? 'Link temporário de pareamento (uso único)' : 'Sem QR code remoto ativo'
  )
  const primaryWarning = document.getElementById('panel-primary-warning')
  if (primaryWarning) {
    const warningText = publicLink
      ? 'O QR/link expira em poucos minutos e só autoriza o aparelho após aprovação neste painel.'
      : tunnel.enabled && tunnel.state !== 'disabled'
        ? 'O acesso remoto só é liberado com o túnel HTTPS protegido e aprovação presencial.'
        : 'Use o painel local ou ative o túnel protegido com um e-mail autorizado.'
    if (primaryWarning.textContent !== warningText) {
      primaryWarning.textContent = warningText
    }
  }

  updatePairingCard(pending)
  updateSettingsCard(info)

  setDot('panel-saker-dot', saker.connected ? 'online' : 'offline')
  setText(
    'panel-saker-value',
    saker.connected
      ? `Conectado · ${saker.sessionCount} chat${saker.sessionCount === 1 ? '' : 's'}`
      : 'Sem conexão'
  )
  if (tunnel.state === 'running') {
    setDot('panel-tunnel-dot', 'online')
    setText('panel-tunnel-value', tunnel.protected ? 'Ativo e protegido' : 'Ativo sem proteção')
  } else if (tunnel.state === 'starting') {
    setDot('panel-tunnel-dot', 'working')
    setText('panel-tunnel-value', 'Iniciando')
  } else if (tunnel.state === 'error') {
    setDot('panel-tunnel-dot', 'offline')
    setText('panel-tunnel-value', 'Indisponível')
  } else {
    setDot('panel-tunnel-dot', 'idle')
    setText('panel-tunnel-value', tunnel.enabled ? 'Parado' : 'Desativado')
  }

  const detailText = tunnel.error
    ? tunnel.error
    : !saker.connected
      ? saker.error || 'Abra o app Saker neste PC.'
      : `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}. Deixe a janela do Saker Pocket aberta.`
  setText('panel-detail-text', detailText)

  const ready = saker.connected && publicLink && tunnel.protected
  setDot(
    'panel-top-dot',
    ready ? 'online' : tunnel.state === 'error' || !saker.connected ? 'offline' : 'working'
  )
  setText(
    'panel-top-text',
    ready
      ? 'Pronto para parear'
      : pending
        ? 'Aguardando aprovação'
        : saker.connected
          ? tunnel.protected
            ? 'Aguardando pareamento'
            : 'Aguardando túnel'
          : 'Aguardando Saker'
  )
}

async function ensurePanelSession() {
  try {
    await apiRequest('/api/painel/session', { method: 'POST' })
    return true
  } catch {
    return false
  }
}

async function copyFromInput(input, button) {
  if (!input) {
    return
  }
  const value = input.value
  let copied = false
  try {
    await navigator.clipboard.writeText(value)
    copied = true
  } catch {
    try {
      input.focus()
      input.select()
      copied = document.execCommand('copy')
    } catch {
      copied = false
    }
  }
  button.innerHTML = `${copied ? CHECK_ICON : COPY_ICON}<span>${copied ? 'Copiado!' : 'Selecione e copie'}</span>`
  setTimeout(() => {
    if (!button.isConnected) {
      return
    }
    button.innerHTML = `${COPY_ICON}<span>Copiar</span>`
  }, 1600)
}

async function runPanelAction(action) {
  if (panelState.actionBusy) {
    return
  }
  const pending = panelState.latestInfo?.security?.pendingPairings?.[0] ?? null
  if (!pending) {
    return
  }
  const errorEl = document.getElementById('panel-pairing-error')
  if (errorEl) {
    errorEl.hidden = true
  }
  panelState.actionBusy = true
  updatePairingCard(pending)
  try {
    await apiRequest(`/api/painel/pairing/${action === 'approve-pairing' ? 'approve' : 'reject'}`, {
      method: 'POST',
      body: { requestId: pending.id }
    })
    scheduleNext(300)
  } catch (error) {
    if (errorEl) {
      errorEl.textContent = error instanceof Error ? error.message : 'Não consegui concluir a ação.'
      errorEl.hidden = false
    }
  } finally {
    panelState.actionBusy = false
    updatePairingCard(panelState.latestInfo?.security?.pendingPairings?.[0] ?? null)
  }
}

async function saveEmailSetting() {
  const input = document.getElementById('panel-email-input')
  const status = document.getElementById('panel-settings-status')
  if (!input) {
    return
  }
  const email = input.value.trim()
  if (status) {
    status.textContent = 'Salvando…'
  }
  try {
    await apiRequest('/api/painel/settings', {
      method: 'POST',
      body: { authorizedEmail: email }
    })
    if (status) {
      status.textContent = 'E-mail salvo. O túnel será reiniciado se necessário.'
    }
    scheduleNext(500)
  } catch (error) {
    if (status) {
      status.textContent = error instanceof Error ? error.message : 'Não consegui salvar o e-mail.'
    }
  }
}

document.addEventListener('click', (event) => {
  const actionButton = event.target.closest?.('[data-panel-action]')
  if (actionButton) {
    void runPanelAction(actionButton.dataset.panelAction)
    return
  }
  if (event.target.closest?.('#panel-save-email')) {
    void saveEmailSetting()
    return
  }
  const button = event.target.closest?.('[data-copy-target]')
  if (!button) {
    return
  }
  const input = document.getElementById(button.dataset.copyTarget)
  void copyFromInput(input, button)
})

function scheduleNext(delay) {
  if (panelState.stopped) {
    return
  }
  clearTimeout(panelState.pollTimer)
  panelState.pollTimer = setTimeout(() => void poll(), delay)
}

async function poll(retriedSession = false) {
  try {
    const info = await apiRequest('/api/painel-info')
    updatePanel(info)
    scheduleNext(2500)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && !retriedSession) {
      if (await ensurePanelSession()) {
        await poll(true)
        return
      }
    }
    if (error instanceof ApiError && error.status === 401) {
      panelState.stopped = true
      renderMessage(
        'Sessão do painel expirada.',
        'Recarregue esta página neste computador para abrir uma nova sessão local do painel.'
      )
      return
    }
    const pillText = document.getElementById('panel-top-text')
    const pillDot = document.getElementById('panel-top-dot')
    if (pillText) {
      pillText.textContent = 'Reconectando…'
    }
    if (pillDot) {
      pillDot.dataset.tone = 'working'
    }
    if (!panelState.latestInfo) {
      renderSkeleton()
      setText('panel-top-text', 'Reconectando…')
      setDot('panel-top-dot', 'working')
    }
    scheduleNext(2500)
  }
}

async function bootPanel() {
  renderSkeleton()
  if (!(await ensurePanelSession())) {
    panelState.stopped = true
    renderMessage(
      'Não consegui abrir o painel local.',
      'Abra o painel neste computador pelo endereço exibido no terminal do Saker Pocket.'
    )
    return
  }
  await poll()
}

void bootPanel()
