import { ApiError, apiRequest, getStoredToken, setStoredToken } from './api.js'

const COPY_ICON =
  '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'
const CHECK_ICON =
  '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'

function resolveToken() {
  const hash = location.hash.replace(/^#/, '')
  if (hash.startsWith('t=')) {
    const fromHash = new URLSearchParams(hash).get('t')
    if (fromHash) {
      setStoredToken(fromHash)
      history.replaceState(null, '', '/painel')
      return fromHash
    }
  }
  return getStoredToken()
}

const token = resolveToken()
const root = document.getElementById('painel-root')
let latestInfo = null
let pollTimer = null
let stopped = false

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
      <p class="panel-error">${title}</p>
      <p class="panel-warning">${message}</p>
    </div>`
}

function renderSkeleton() {
  root.innerHTML = `${headerHtml()}
    <div class="panel-card">
      <div class="panel-qr-wrap" id="panel-qr-wrap">
        <img id="panel-qr" alt="QR code para abrir o Saker Pocket no celular" hidden />
        <div class="panel-qr-placeholder" id="panel-qr-placeholder">
          <span class="spinner"></span>
          <span>Carregando…</span>
        </div>
      </div>
      <div>
        <p class="panel-section-label" id="panel-primary-label">Link para abrir no celular</p>
        <div class="panel-link-row">
          <input id="panel-primary-input" class="panel-link-input" readonly aria-label="Link para abrir no celular" />
          <button type="button" class="panel-copy-button" id="panel-copy-primary" data-copy-target="panel-primary-input">
            ${COPY_ICON}<span>Copiar</span>
          </button>
        </div>
      </div>
      <p class="panel-warning" id="panel-primary-warning"></p>
    </div>
    <div class="panel-card">
      <p class="panel-section-label">Como usar</p>
      <ol class="panel-steps">
        <li>Abra a câmera do celular e escaneie o QR code, ou abra o link no navegador do celular.</li>
        <li>No celular, use “Adicionar à tela inicial” para abrir o Saker como um app.</li>
        <li>Escolha um projeto e um chat para acompanhar ao vivo e enviar mensagens.</li>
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
    <div class="panel-card" id="panel-alt-card" hidden>
      <p class="panel-section-label">Outros endereços</p>
      <div class="panel-alternates" id="panel-alternates"></div>
    </div>
    <p class="panel-muted" id="panel-footnote">
      Este link é secreto: quem tiver acesso a ele pode ler e enviar mensagens nos seus chats.
      O endereço do túnel muda a cada reinício. Para trocar o código, rode novamente com --novo-token.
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

function updatePanel(info) {
  latestInfo = info
  const publicLink = info.links?.public ?? null
  const lanLinks = Array.isArray(info.links?.lan) ? info.links.lan : []
  const phoneLink = publicLink || lanLinks[0] || null
  const primaryLink = phoneLink || info.links?.local || info.primaryUrl
  const tunnel = info.tunnel ?? { enabled: false, state: 'disabled', error: null }
  const saker = info.saker ?? { connected: false, error: null, sessionCount: 0, projectCount: 0 }

  const qr = document.getElementById('panel-qr')
  const placeholder = document.getElementById('panel-qr-placeholder')
  if (qr && placeholder) {
    const wrap = document.getElementById('panel-qr-wrap')
    if (phoneLink && info.qrDataUrl) {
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
        spinner.className = 'spinner'
        placeholder.removeAttribute('data-tone')
        text.textContent = 'Iniciando o túnel HTTPS… O QR code aparece aqui em alguns segundos.'
        placeholder.append(spinner, text)
      } else if (tunnel.state === 'error') {
        placeholder.dataset.tone = 'error'
        text.textContent = `Túnel indisponível: ${tunnel.error ?? 'erro desconhecido'}. Use --lan na mesma rede Wi-Fi ou tente novamente.`
        placeholder.append(text)
      } else {
        placeholder.removeAttribute('data-tone')
        text.textContent =
          'Túnel desativado. Para abrir no celular, rode com --lan na mesma rede Wi-Fi ou remova --sem-tunel.'
        placeholder.append(text)
      }
    }
  }

  const primaryInput = document.getElementById('panel-primary-input')
  if (primaryInput && primaryInput.value !== primaryLink) {
    primaryInput.value = primaryLink ?? ''
  }
  setText(
    'panel-primary-label',
    publicLink
      ? 'Link para abrir no celular'
      : lanLinks[0]
        ? 'Link na mesma rede Wi-Fi'
        : tunnel.enabled && tunnel.state !== 'disabled'
          ? 'Link local (o túnel ainda está iniciando)'
          : 'Link neste PC'
  )
  const primaryWarning = document.getElementById('panel-primary-warning')
  if (primaryWarning) {
    const warningText = publicLink
      ? 'Funciona fora de casa pelo túnel HTTPS. O endereço muda quando o Saker Pocket é reiniciado.'
      : tunnel.enabled && tunnel.state === 'starting' && !lanLinks[0]
        ? 'Aguardando o túnel HTTPS. Este link local só abre neste PC.'
        : lanLinks[0] && !publicLink
          ? 'Funciona só em celulares na mesma rede Wi-Fi deste PC.'
          : 'Sem túnel ativo. Este link só abre neste PC.'
    if (primaryWarning.textContent !== warningText) {
      primaryWarning.textContent = warningText
    }
  }

  const alternatives = []
  if (publicLink) {
    alternatives.push({ label: 'Neste PC', value: info.links.local })
  }
  if (lanLinks.length > 0) {
    const rest = lanLinks[0] === primaryLink ? lanLinks.slice(1) : lanLinks
    rest.forEach((link, index) => {
      alternatives.push({ label: `Wi-Fi ${index + 1}`, value: link })
    })
    if (publicLink) {
      alternatives.unshift({ label: 'Wi-Fi (mesma rede)', value: lanLinks[0] })
    }
  }
  const altCard = document.getElementById('panel-alt-card')
  const altWrap = document.getElementById('panel-alternates')
  if (altCard && altWrap) {
    const signature = JSON.stringify(alternatives)
    if (altWrap.dataset.signature !== signature) {
      altWrap.dataset.signature = signature
      altWrap.replaceChildren()
      for (const entry of alternatives) {
        const row = document.createElement('div')
        row.className = 'panel-alt-row'
        const label = document.createElement('p')
        label.className = 'panel-section-label'
        label.textContent = entry.label
        const linkRow = document.createElement('div')
        linkRow.className = 'panel-link-row'
        const input = document.createElement('input')
        input.className = 'panel-link-input'
        input.readOnly = true
        input.value = entry.value
        input.setAttribute('aria-label', entry.label)
        const id = `panel-alt-${alternatives.indexOf(entry)}`
        input.id = id
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'panel-copy-button'
        button.dataset.copyTarget = id
        button.innerHTML = `${COPY_ICON}<span>Copiar</span>`
        linkRow.append(input, button)
        row.append(label, linkRow)
        altWrap.append(row)
      }
    }
    altCard.hidden = alternatives.length === 0
  }

  setDot('panel-saker-dot', saker.connected ? 'online' : 'offline')
  setText(
    'panel-saker-value',
    saker.connected
      ? `Conectado · ${saker.sessionCount} chat${saker.sessionCount === 1 ? '' : 's'}`
      : 'Sem conexão'
  )
  if (tunnel.state === 'running') {
    setDot('panel-tunnel-dot', 'online')
    setText('panel-tunnel-value', 'Ativo')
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

  const ready = saker.connected && phoneLink
  setDot(
    'panel-top-dot',
    ready ? 'online' : tunnel.state === 'error' || !saker.connected ? 'offline' : 'working'
  )
  setText(
    'panel-top-text',
    ready ? 'Pronto para usar' : saker.connected ? 'Aguardando túnel' : 'Aguardando Saker'
  )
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

document.addEventListener('click', (event) => {
  const button = event.target.closest?.('[data-copy-target]')
  if (!button) {
    return
  }
  const input = document.getElementById(button.dataset.copyTarget)
  void copyFromInput(input, button)
})

function scheduleNext(delay) {
  if (stopped) {
    return
  }
  clearTimeout(pollTimer)
  pollTimer = setTimeout(() => void poll(), delay)
}

async function poll() {
  try {
    const info = await apiRequest('/api/painel-info', { token })
    updatePanel(info)
    scheduleNext(2500)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      stopped = true
      renderMessage(
        'Código de acesso inválido.',
        'O código deste painel não confere mais com o Saker Pocket em execução. Reinicie o Saker Pocket pelo atalho Abrir Saker no Celular para abrir o painel atualizado.'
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
    if (!latestInfo) {
      renderSkeleton()
      setText('panel-top-text', 'Reconectando…')
      setDot('panel-top-dot', 'working')
    }
    scheduleNext(2500)
  }
}

if (!token) {
  renderMessage(
    'Abra este painel pelo link do terminal.',
    'O endereço do painel contém o código de acesso. Rode o atalho Abrir Saker no Celular novamente ou copie a linha "Painel com QR code" exibida no terminal.'
  )
} else {
  renderSkeleton()
  void poll()
}
