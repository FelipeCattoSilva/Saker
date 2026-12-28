import {
  ApiError,
  apiRequest,
  authenticateStoredDevice,
  clearDeviceCredentials,
  consumePairingInviteFromLocation,
  finishPairingRequest,
  getCurrentSession,
  getPairingStatus,
  loadDeviceCredentials,
  parsePairingInviteInput,
  refreshCurrentSession,
  startPairingRequest
} from './api.js'
import {
  activityTail,
  agentLabel,
  agentName,
  escapeHtml,
  formatClock,
  formatElapsed,
  formatRelative,
  renderMarkdown,
  statusLabel,
  statusTone
} from './markdown.js'

const appRoot = document.getElementById('app')
const toastEl = document.getElementById('toast')

const ICONS = {
  back: '<svg class="icon icon-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  send: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
  stop: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  chevronDown:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  chevronUp:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>',
  chevronRight:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  image:
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
  clipboard:
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h4"/></svg>',
  close:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  check:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  trash:
    '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
  mic: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>'
}

const app = {
  authenticated: false,
  session: null,
  permissions: [],
  device: null,
  sessionExpiresAt: 0,
  bootRetryTimer: null,
  view: 'boot',
  route: { name: 'home' },
  pairingBusy: false,
  serverState: null,
  reachable: true,
  connectionError: null,
  lastStateOkAt: 0,
  refreshing: false,
  pollTimer: null,
  chat: null,
  chatTab: 'conversa',
  screen: null,
  screenError: null,
  showHistory: false,
  sending: false,
  interrupting: false,
  composerError: '',
  drafts: new Map(),
  termFontSize: clampFontSize(Number(localStorage.getItem('saker-pocket.termFontSize')) || 12),
  followBottom: true,
  forceScrollChat: true,
  lastHomeHtml: null,
  lastChatHtml: null,
  lastTerminalText: null,
  suppressScroll: false,
  toastTimer: null,
  answeredPromptByHandle: new Map(),
  promptSelections: {},
  promptDraftKey: '',
  promptSelectionRevision: 0,
  promptDockSignature: '',
  promptSubmitting: false,
  promptError: '',
  attachedImages: [],
  attachmentBusy: false,
  attachmentBusyLabel: '',
  lastAttachmentHtml: null,
  dictation: null,
  dictating: false,
  dictationStarting: false,
  dictationStopping: false,
  transcript: null,
  transcriptDetailState: new Map(),
  scrollAnchorFromBottom: null,
  hidingMessageId: ''
}

function clampFontSize(value) {
  if (!Number.isFinite(value)) {
    return 12
  }
  return Math.min(18, Math.max(10, Math.round(value)))
}

function parseRouteFromLocation() {
  const raw = location.hash || '#/'
  if (raw.startsWith('#/c/')) {
    let handle = raw.slice(4)
    try {
      handle = decodeURIComponent(handle)
    } catch {
      return { name: 'home' }
    }
    if (/^[A-Za-z0-9_-]{1,160}$/.test(handle)) {
      return { name: 'chat', handle }
    }
  }
  return { name: 'home' }
}

function showToast(message) {
  if (!toastEl) {
    return
  }
  toastEl.textContent = message
  toastEl.dataset.show = 'true'
  clearTimeout(app.toastTimer)
  app.toastTimer = setTimeout(() => {
    toastEl.dataset.show = 'false'
  }, 2200)
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return
  }
  if (
    location.protocol !== 'https:' &&
    location.hostname !== 'localhost' &&
    location.hostname !== '127.0.0.1'
  ) {
    return
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

/* ---------------- Pairing ---------------- */

let pairingPending = null
let reauthInFlight = null

function isPairingView() {
  return app.view === 'pairing' || app.view === 'pairing-pending'
}

function clearPairingPending() {
  if (pairingPending?.timer) {
    clearTimeout(pairingPending.timer)
  }
  pairingPending = null
}

function renderPairing(message = '') {
  clearTimeout(app.pollTimer)
  clearTimeout(app.bootRetryTimer)
  app.bootRetryTimer = null
  clearPairingPending()
  app.view = 'pairing'
  app.route = { name: 'home' }
  app.serverState = null
  app.chat = null
  document.title = 'Saker Pocket'
  appRoot.innerHTML = `
    <div class="pairing-view" data-view="pairing">
      <div class="pairing-card">
        <div class="brand-lockup">
          <img class="brand-icon" src="/icons/icon-192.png" alt="" />
        </div>
        <div>
          <h1 class="pairing-title">Saker Pocket</h1>
          <p class="pairing-subtitle">Seus projetos e chats do Saker no celular.</p>
        </div>
        <form id="pairing-form" autocomplete="off" novalidate>
          <label class="field-label" for="pairing-input">Link temporário de pareamento</label>
          <input
            id="pairing-input"
            class="text-input"
            type="text"
            inputmode="text"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Cole o link temporário gerado no PC"
            aria-describedby="pairing-error"
          />
          <p id="pairing-error" class="form-error" role="alert" ${message ? '' : 'hidden'} style="margin-top: 8px">${escapeHtml(message)}</p>
          <button type="submit" id="pairing-submit" class="primary-button" style="width: 100%; margin-top: 12px">Solicitar pareamento</button>
        </form>
        <div class="pairing-help">
          <ol>
            <li>No PC, abra o <strong>Saker</strong> e clique em <strong>Mobile</strong>.</li>
            <li>Escaneie o QR code temporário exibido no desktop.</li>
            <li>Compare o código no celular com o do PC e aprove o dispositivo no Saker.</li>
          </ol>
          <p>O QR code é de uso único e expira em poucos minutos. Conhecer o link não dá acesso aos seus chats.</p>
        </div>
      </div>
    </div>`
}

function renderPairingPending(code) {
  clearTimeout(app.pollTimer)
  app.view = 'pairing-pending'
  app.serverState = null
  app.chat = null
  document.title = 'Saker Pocket'
  appRoot.innerHTML = `
    <div class="pairing-view" data-view="pairing-pending">
      <div class="pairing-card">
        <div class="brand-lockup">
          <img class="brand-icon" src="/icons/icon-192.png" alt="" />
        </div>
        <div>
          <h1 class="pairing-title">Confirme no PC</h1>
          <p class="pairing-subtitle">Abra o Saker no computador e aprove este dispositivo somente se o código abaixo for o mesmo exibido lá.</p>
        </div>
        <div class="pairing-code" role="status" aria-label="Código de verificação do pareamento">${escapeHtml(code)}</div>
        <p id="pairing-pending-status" class="pairing-help">Aguardando aprovação no Saker…</p>
        <button type="button" id="pairing-cancel" class="primary-button" style="width: 100%">Cancelar</button>
      </div>
    </div>`
  document.getElementById('pairing-cancel')?.addEventListener('click', () => {
    const pending = pairingPending
    clearPairingPending()
    if (pending) {
      void apiRequest('/api/pair/cancel', {
        method: 'POST',
        body: { requestId: pending.requestId, pollSecret: pending.pollSecret }
      }).catch(() => undefined)
    }
    renderPairing()
  })
}

function showPairingError(message) {
  const errorEl = document.getElementById('pairing-error')
  if (!errorEl) {
    return
  }
  errorEl.textContent = message
  errorEl.hidden = false
}

function setPairingPendingStatus(message) {
  const element = document.getElementById('pairing-pending-status')
  if (element) {
    element.textContent = message
  }
}

function schedulePairingPoll(delay = 1500) {
  if (!pairingPending) {
    return
  }
  if (pairingPending.timer) {
    clearTimeout(pairingPending.timer)
  }
  pairingPending.timer = setTimeout(() => {
    void pollPairingStatus()
  }, delay)
}

async function pollPairingStatus() {
  const pending = pairingPending
  if (!pending || app.view !== 'pairing-pending') {
    return
  }
  if (Date.now() > pending.expiresAt) {
    clearPairingPending()
    renderPairing('O QR code temporário expirou. Gere outro no PC.')
    return
  }
  try {
    const result = await getPairingStatus(pending.requestId, pending.pollSecret)
    if (pairingPending !== pending) {
      return
    }
    if (result.status === 'approved' && typeof result.deviceId === 'string') {
      clearPairingPending()
      try {
        const completed = await finishPairingRequest({
          deviceId: result.deviceId,
          privateKey: pending.privateKey
        })
        applyAuth(completed.auth)
        void openAuthenticatedApp()
      } catch (error) {
        renderPairing(
          error instanceof Error ? error.message : 'Não consegui ativar este dispositivo.'
        )
      }
      return
    }
    if (result.status === 'rejected') {
      clearPairingPending()
      renderPairing('O pedido de pareamento foi rejeitado no PC.')
      return
    }
    if (result.status === 'expired') {
      clearPairingPending()
      renderPairing('O QR code temporário expirou. Gere outro no PC.')
      return
    }
    setPairingPendingStatus('Aguardando aprovação no Saker…')
    schedulePairingPoll(1400)
  } catch (error) {
    if (pairingPending !== pending) {
      return
    }
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
      clearPairingPending()
      renderPairing(error.message || 'Não consegui continuar o pareamento.')
      return
    }
    setPairingPendingStatus('Sem conexão. Tentando consultar a aprovação novamente…')
    schedulePairingPoll(2200)
  }
}

async function startPairingFlow(inviteToken) {
  clearPairingPending()
  try {
    const response = await startPairingRequest(inviteToken, 'Celular')
    pairingPending = {
      requestId: response.requestId,
      pollSecret: response.pollSecret,
      privateKey: response.privateKey,
      expiresAt: Number(response.expiresAt) || Date.now() + 300000,
      timer: null
    }
    renderPairingPending(response.verificationCode)
    schedulePairingPoll(1400)
  } catch (error) {
    renderPairing(error instanceof Error ? error.message : 'Não consegui iniciar o pareamento.')
  }
}

async function submitPairingForm() {
  const input = document.getElementById('pairing-input')
  const button = document.getElementById('pairing-submit')
  if (!input || app.pairingBusy) {
    return
  }
  const invite = parsePairingInviteInput(input.value)
  if (!invite) {
    showPairingError('Não reconheci esse link temporário. Use o QR code atual do PC.')
    return
  }
  app.pairingBusy = true
  if (button) {
    button.disabled = true
    button.textContent = 'Solicitando…'
  }
  const errorEl = document.getElementById('pairing-error')
  if (errorEl) {
    errorEl.hidden = true
  }
  try {
    await startPairingFlow(invite)
  } finally {
    app.pairingBusy = false
    if (button && button.isConnected) {
      button.disabled = false
      button.textContent = 'Solicitar pareamento'
    }
  }
}

function applyAuth(auth) {
  app.authenticated = true
  app.session = auth?.session ?? null
  app.permissions = Array.isArray(auth?.permissions) ? auth.permissions : []
  app.device = auth?.device ?? null
  app.sessionExpiresAt = Number(auth?.session?.expiresAt) || 0
  app.reachable = true
  app.connectionError = null
}

function resetAuthenticatedState() {
  app.authenticated = false
  app.session = null
  app.permissions = []
  app.device = null
  app.sessionExpiresAt = 0
  app.serverState = null
  app.screen = null
  app.chat = null
  app.route = { name: 'home' }
  app.view = 'boot'
}

function scheduleBootRetry(delay = 2400) {
  clearTimeout(app.bootRetryTimer)
  app.bootRetryTimer = setTimeout(() => {
    app.bootRetryTimer = null
    void boot()
  }, delay)
}

async function recoverFromUnauthorized({ reason = '' } = {}) {
  if (reauthInFlight) {
    return reauthInFlight
  }
  reauthInFlight = (async () => {
    clearTimeout(app.pollTimer)
    clearTimeout(app.bootRetryTimer)
    app.bootRetryTimer = null
    let stored = null
    try {
      stored = await loadDeviceCredentials()
    } catch {
      stored = null
    }
    if (stored) {
      try {
        const authenticated = await authenticateStoredDevice()
        if (authenticated) {
          applyAuth(authenticated.auth)
          resetChatTransientState()
          app.answeredPromptByHandle.clear()
          if (app.view === 'route') {
            schedulePoll(700)
            return true
          }
          await openAuthenticatedApp()
          return true
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          await clearDeviceCredentials()
        } else if (error instanceof ApiError && error.status === 0) {
          app.reachable = false
          app.connectionError = error.message
          renderPairing('Sem conexão com o Saker Pocket. Tentando reconectar…')
          scheduleBootRetry()
          return false
        }
      }
    }
    resetAuthenticatedState()
    resetChatTransientState()
    app.answeredPromptByHandle.clear()
    renderPairing(reason || 'Seu acesso expirou ou foi encerrado. Use um novo QR code no PC.')
    return false
  })()
  try {
    return await reauthInFlight
  } finally {
    reauthInFlight = null
  }
}

function handleUnauthorized() {
  void recoverFromUnauthorized({ reason: 'Sua sessão expirou ou foi encerrada.' })
}

async function openAuthenticatedApp() {
  app.view = 'route'
  app.route = parseRouteFromLocation()
  try {
    const state = await apiRequest('/api/state')
    applyState(state)
    app.reachable = true
    app.connectionError = null
    app.view = 'route'
    renderRoute({ reset: true })
    schedulePoll(900)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await recoverFromUnauthorized({ reason: 'Sua sessão expirou ou foi encerrada.' })
      return
    }
    app.reachable = false
    app.connectionError = error instanceof Error ? error.message : 'Sem conexão.'
    app.view = 'route'
    app.route = parseRouteFromLocation()
    renderRoute({ reset: true })
    schedulePoll(1800)
  }
}

/* ---------------- State & polling ---------------- */

function applyState(state) {
  app.serverState = state
}

function schedulePoll(delay = app.reachable ? 1300 : 2200) {
  clearTimeout(app.pollTimer)
  if (app.view !== 'route' || document.hidden) {
    return
  }
  app.pollTimer = setTimeout(() => {
    void refreshOnce()
  }, delay)
}

function refreshSoon() {
  clearTimeout(app.pollTimer)
  app.pollTimer = null
  void refreshOnce()
}

function mergeTranscriptPage(previous, page) {
  const recent = Array.isArray(page.messages) ? page.messages : []
  const sameHandle = previous && previous.handle === page.handle
  const target = sameHandle
    ? previous
    : {
        handle: page.handle,
        available: false,
        reason: null,
        messages: [],
        hasMore: false,
        beforeOffset: null,
        pending: false,
        loadedOlder: false,
        loadingOlder: false,
        olderError: '',
        updatedAt: 0
      }
  if (!page.available) {
    target.available = false
    target.reason = page.reason ?? null
    target.messages = []
    target.hasMore = false
    target.beforeOffset = null
    target.pending = false
    target.loadedOlder = false
    target.loadingOlder = false
    target.hiddenCount = 0
    target.updatedAt = page.updatedAt ?? Date.now()
    return target
  }
  target.available = true
  target.reason = null
  target.pending = page.pending === true
  target.hiddenCount = Number.isInteger(page.hiddenCount) ? page.hiddenCount : 0
  target.updatedAt = page.updatedAt ?? Date.now()
  if (sameHandle && target.loadedOlder) {
    const recentIds = new Set(recent.map((message) => message.id))
    const older = target.messages.filter((message) => !recentIds.has(message.id))
    target.messages = [...older, ...recent]
    return target
  }
  target.messages = recent
  target.hasMore = page.hasMore === true
  target.beforeOffset = Number.isInteger(page.beforeOffset) ? page.beforeOffset : null
  target.loadedOlder = false
  target.loadingOlder = false
  target.olderError = ''
  return target
}

async function refreshOnce() {
  if (!app.authenticated || app.view !== 'route') {
    return
  }
  if (app.refreshing || document.hidden) {
    return
  }
  app.refreshing = true
  const route = app.route
  const screenHandle = route.name === 'chat' && app.chat === route.handle ? route.handle : null
  try {
    if (app.sessionExpiresAt && Date.now() > app.sessionExpiresAt - 5 * 60 * 1000) {
      try {
        const refreshed = await refreshCurrentSession()
        applyAuth(refreshed)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          await recoverFromUnauthorized({ reason: 'Sua sessão expirou. Reconectando…' })
          return
        }
      }
    }
    const statePromise = apiRequest('/api/state')
    const screenPromise = screenHandle
      ? apiRequest(`/api/chats/${encodeURIComponent(screenHandle)}/screen`).catch((error) => ({
          __screenError: error
        }))
      : Promise.resolve(null)
    const transcriptPromise = screenHandle
      ? apiRequest(`/api/chats/${encodeURIComponent(screenHandle)}/transcript?limit=40`, {
          timeoutMs: 20000
        }).catch((error) => ({ __transcriptError: error }))
      : Promise.resolve(null)
    const [state, screenResult, transcriptResult] = await Promise.all([
      statePromise,
      screenPromise,
      transcriptPromise
    ])
    app.reachable = true
    app.connectionError = null
    app.lastStateOkAt = Date.now()
    applyState(state)
    if (screenHandle && app.route.name === 'chat' && app.chat === screenHandle) {
      if (screenResult) {
        if (screenResult.__screenError) {
          const error = screenResult.__screenError
          if (error instanceof ApiError && error.status === 401) {
            throw error
          }
          app.screenError =
            error instanceof Error ? error.message : 'Não consegui ler a tela do chat.'
        } else {
          app.screen = screenResult.screen
          app.screenError = null
        }
      }
      if (transcriptResult) {
        if (transcriptResult.__transcriptError) {
          const error = transcriptResult.__transcriptError
          if (error instanceof ApiError && error.status === 401) {
            throw error
          }
        } else if (transcriptResult.transcript) {
          app.transcript = mergeTranscriptPage(app.transcript, transcriptResult.transcript)
        }
      }
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await recoverFromUnauthorized({ reason: 'Sua sessão expirou ou foi encerrada.' })
      return
    }
    app.reachable = false
    app.connectionError = error instanceof Error ? error.message : 'Sem conexão.'
  } finally {
    app.refreshing = false
    if (app.view === 'route') {
      updateCurrentView()
      schedulePoll()
    }
  }
}

function getActiveSession() {
  if (!app.chat || !app.serverState?.projects) {
    return null
  }
  for (const project of app.serverState.projects) {
    for (const session of project.sessions ?? []) {
      if (session.handle === app.chat) {
        return session
      }
    }
  }
  return null
}

function getActiveProject(session) {
  if (!session || !app.serverState?.projects) {
    return null
  }
  return (
    app.serverState.projects.find((project) =>
      (project.sessions ?? []).some((entry) => entry.handle === session.handle)
    ) ?? null
  )
}

function revokeAttachmentUrls(images) {
  for (const image of images) {
    try {
      if (image.previewUrl) {
        URL.revokeObjectURL(image.previewUrl)
      }
    } catch {
      // ignore revoke failures
    }
  }
}

function clearAttachments() {
  if (app.attachedImages.length > 0) {
    revokeAttachmentUrls(app.attachedImages)
  }
  app.attachedImages = []
  app.lastAttachmentHtml = null
  app.attachmentBusyLabel = ''
}

function resetChatTransientState() {
  cancelDictation({ abort: true, update: false })
  clearAttachments()
  app.attachmentBusy = false
  app.composerError = ''
  app.dictation = null
  app.dictating = false
  app.dictationStarting = false
  app.dictationStopping = false
  app.promptSelections = {}
  app.promptDraftKey = ''
  app.promptSelectionRevision = 0
  app.promptDockSignature = ''
  app.promptSubmitting = false
  app.promptError = ''
  app.transcript = null
  app.transcriptDetailState = new Map()
  app.scrollAnchorFromBottom = null
  app.hidingMessageId = ''
}

function activePromptFor(session) {
  const handle = app.chat
  const prompt = session?.pendingPrompt ?? null
  if (!handle) {
    return null
  }
  if (!prompt) {
    app.answeredPromptByHandle.delete(handle)
    return null
  }
  if (app.answeredPromptByHandle.get(handle) === prompt.promptId) {
    return null
  }
  if (app.answeredPromptByHandle.has(handle)) {
    app.answeredPromptByHandle.delete(handle)
  }
  return prompt
}

/* ---------------- Routing / shells ---------------- */

function renderRoute() {
  if (app.view !== 'route') {
    return
  }
  if (app.route.name === 'chat') {
    const handle = app.route.handle
    if (app.chat !== handle || !appRoot.querySelector('.chat-view')) {
      resetChatTransientState()
      app.chat = handle
      app.chatTab = 'conversa'
      app.screen = null
      app.screenError = null
      app.showHistory = false
      app.followBottom = true
      app.forceScrollChat = true
      app.lastChatHtml = null
      app.lastTerminalText = null
      app.suppressScroll = false
      renderChatShell(handle)
    }
    updateChatView()
  } else {
    if (app.chat !== null || app.attachedImages.length > 0) {
      resetChatTransientState()
    }
    app.chat = null
    app.screen = null
    app.screenError = null
    app.lastHomeHtml = null
    renderHomeShell()
    updateHomeView()
  }
}

function handleRouteChange() {
  if (isPairingView() || app.view === 'boot') {
    return
  }
  app.view = 'route'
  app.route = parseRouteFromLocation()
  renderRoute()
  refreshSoon()
}

function openChat(handle) {
  const nextHash = `#/c/${encodeURIComponent(handle)}`
  if (location.hash === nextHash) {
    handleRouteChange()
    return
  }
  location.hash = nextHash
}

function goBack() {
  if (location.hash && location.hash !== '#/') {
    location.hash = '#/'
  } else if (app.view === 'route' && app.route.name !== 'home') {
    location.hash = '#/'
  }
}

function updateCurrentView() {
  if (app.view !== 'route') {
    return
  }
  if (app.route.name === 'chat') {
    if (app.chat !== app.route.handle || !appRoot.querySelector('.chat-view')) {
      renderRoute()
      return
    }
    updateChatView()
  } else {
    if (!appRoot.querySelector('.home-view')) {
      renderRoute()
      return
    }
    updateHomeView()
  }
}

/* ---------------- Home ---------------- */

function renderHomeShell() {
  appRoot.innerHTML = `
    <div class="home-view" data-view="home">
      <header class="home-header">
        <div class="home-header-row">
          <div class="brand-lockup" style="flex: 1; min-width: 0">
            <img class="brand-icon" src="/icons/icon-192.png" alt="" />
            <span class="brand-name">Saker Pocket</span>
          </div>
          <span class="status-pill" id="home-pill">
            <span class="status-dot" id="home-pill-dot" data-tone="idle"></span>
            <span id="home-pill-text">Conectando…</span>
          </span>
        </div>
        <p class="home-subtitle">Seus projetos e chats do Saker neste PC.</p>
      </header>
      <div id="home-banner"></div>
      <div id="home-scroll" class="home-scroll"></div>
    </div>`
}

function homeConnectionPill() {
  if (!app.reachable) {
    return { tone: 'offline', text: 'Sem conexão' }
  }
  if (app.serverState?.connected) {
    return { tone: 'online', text: 'Saker conectado' }
  }
  if (app.serverState && !app.serverState.connected) {
    return { tone: 'offline', text: 'Saker sem conexão' }
  }
  return { tone: 'working', text: 'Conectando…' }
}

function homeBannerHtml() {
  if (!app.reachable) {
    return `<div class="banner"><span class="spinner"></span><div class="banner-text">Sem conexão com o Saker Pocket.<small>Tentando reconectar automaticamente…</small></div><button type="button" class="secondary-button" data-action="retry">Tentar de novo</button></div>`
  }
  if (app.serverState && !app.serverState.connected) {
    return `<div class="banner"><span class="status-dot" data-tone="offline"></span><div class="banner-text">${app.serverState.stale ? 'Saker sem conexão. Mostrando os últimos dados.' : 'Não consegui falar com o Saker no PC.'}<small>${escapeHtml(app.serverState.error || 'Verifique se o app Saker está aberto neste PC.')}</small></div><button type="button" class="secondary-button" data-action="retry">Tentar de novo</button></div>`
  }
  return ''
}

function sessionCardHtml(session) {
  const tone = statusTone(session.status, session.statusRaw)
  const agentMeta = [agentName(session.agentType)]
  if (session.model) {
    agentMeta.push(session.model)
  }
  return `<button type="button" class="session-card" data-action="open-chat" data-handle="${escapeHtml(session.handle)}">
    <div class="session-top">
      <span class="agent-badge">${escapeHtml(agentLabel(session.agentType))}</span>
      <span class="session-title">${escapeHtml(session.title)}</span>
      <span class="session-status">
        <span class="status-dot" data-tone="${tone}"></span>
        <span class="status-text" data-tone="${tone}">${escapeHtml(statusLabel(session.status, session.statusRaw))}</span>
      </span>
    </div>
    ${
      session.pendingPrompt
        ? `<p class="session-prompt is-attention">Responder: ${escapeHtml(session.pendingPrompt.title)}</p>`
        : session.prompt
          ? `<p class="session-prompt">${escapeHtml(session.prompt)}</p>`
          : ''
    }
    <div class="session-foot">
      <span>${escapeHtml(agentMeta.join(' · '))}</span>
      ${session.updatedAt ? `<span class="sep">·</span><span>${escapeHtml(formatRelative(session.updatedAt))}</span>` : ''}
    </div>
    ${tone === 'working' ? '<div class="session-working-bar"></div>' : ''}
  </button>`
}

function projectsHtml(projects) {
  const sections = projects.map((project) => {
    const sessions = project.sessions ?? []
    const branch = project.branch
      ? `<span class="project-branch">${escapeHtml(project.branch)}</span>`
      : ''
    const colorStyle = project.color
      ? ` style="background: ${escapeHtml(project.color)}; opacity: 1"`
      : ''
    const body =
      sessions.length > 0
        ? sessions.map(sessionCardHtml).join('')
        : '<p class="project-empty" data-quiet="true">Nenhuma sessão aberta</p>'
    return `<section class="project-section" aria-label="${escapeHtml(project.name)}">
      <div class="project-header">
        <span class="project-color"${colorStyle}></span>
        <span class="project-name">${escapeHtml(project.name)}</span>
        ${branch}
        ${sessions.length > 0 ? `<span class="project-count">${sessions.length} chat${sessions.length === 1 ? '' : 's'}</span>` : ''}
      </div>
      ${body}
    </section>`
  })
  return `${sections.join('')}
    <p class="footer-note">Atualiza sozinho enquanto o Saker Pocket estiver aberto.</p>`
}

function updateHomeView() {
  const pillDot = document.getElementById('home-pill-dot')
  const pillText = document.getElementById('home-pill-text')
  const pill = homeConnectionPill()
  if (pillDot && pillDot.dataset.tone !== pill.tone) {
    pillDot.dataset.tone = pill.tone
  }
  if (pillText && pillText.textContent !== pill.text) {
    pillText.textContent = pill.text
  }

  const bannerEl = document.getElementById('home-banner')
  const bannerHtml = homeBannerHtml()
  if (bannerEl && bannerEl.dataset.html !== bannerHtml) {
    bannerEl.dataset.html = bannerHtml
    bannerEl.innerHTML = bannerHtml
  }

  const scroller = document.getElementById('home-scroll')
  if (!scroller) {
    return
  }
  const state = app.serverState
  let html
  if (state?.projects?.length) {
    html = projectsHtml(state.projects)
  } else if (state?.connected) {
    html = `<div class="empty-state">
      <img class="brand-icon" src="/icons/icon-192.png" alt="" style="width: 44px; height: 44px; border-radius: 12px" />
      <h2>Nenhum projeto por aqui</h2>
      <p>Abra um projeto e um chat no Saker no PC. Eles aparecem aqui automaticamente.</p>
    </div>`
  } else if (state || !app.reachable) {
    html = `<div class="empty-state">
      <span class="spinner"></span>
      <h2>${app.reachable ? 'Saker sem conexão' : 'Sem conexão com o Saker Pocket'}</h2>
      <p>${escapeHtml(app.connectionError || state?.error || 'Verifique se o app Saker está aberto neste PC e se a janela do Saker Pocket continua ativa.')}</p>
      <button type="button" class="secondary-button" data-action="retry">Tentar de novo</button>
    </div>`
  } else {
    html = `<div class="empty-state">
      <span class="spinner"></span>
      <h2>Carregando seus projetos…</h2>
      <p>Falando com o Saker neste PC.</p>
    </div>`
  }
  if (html !== app.lastHomeHtml) {
    const top = scroller.scrollTop
    scroller.innerHTML = html
    scroller.scrollTop = top
    app.lastHomeHtml = html
  }
}

/* ---------------- Chat ---------------- */

function renderChatShell(handle) {
  const draft = app.drafts.get(handle) ?? ''
  appRoot.innerHTML = `
    <div class="chat-view" data-view="chat" data-handle="${escapeHtml(handle)}">
      <header class="chat-header">
        <div class="chat-title-row">
          <button type="button" class="ghost-button" data-action="back" aria-label="Voltar para os projetos" title="Voltar">${ICONS.back}</button>
          <div class="chat-title-block">
            <div class="chat-project" id="chat-project">Saker</div>
            <h1 class="chat-title" id="chat-title">Chat</h1>
          </div>
          <span class="chat-status" id="chat-status"></span>
        </div>
        <div class="segmented" role="tablist" aria-label="Modo de visualização">
          <button type="button" role="tab" id="tab-conversa" data-action="tab" data-tab="conversa" aria-selected="true">Conversa</button>
          <button type="button" role="tab" id="tab-terminal" data-action="tab" data-tab="terminal" aria-selected="false">Terminal ao vivo</button>
        </div>
      </header>
      <div class="terminal-toolbar" id="terminal-toolbar" hidden>
        <span class="toolbar-label" id="terminal-toolbar-label">Tela ao vivo · atualiza automaticamente</span>
        <div class="font-controls">
          <button type="button" data-action="font-dec" aria-label="Diminuir fonte do terminal">A−</button>
          <button type="button" data-action="font-inc" aria-label="Aumentar fonte do terminal">A+</button>
        </div>
      </div>
      <div id="chat-body" class="chat-body chat-scroll" tabindex="-1"></div>
      <section id="prompt-dock" class="prompt-dock" aria-live="polite" hidden></section>
      <button type="button" id="jump-bottom" class="jump-bottom" data-action="jump-bottom" hidden>Ir para o final ${ICONS.chevronDown}</button>
      <form id="composer-form" class="composer" autocomplete="off">
        <p id="composer-error" class="composer-error" role="alert" hidden></p>
        <div id="dictation-status" class="dictation-status" role="status" aria-live="polite" hidden>
          <span class="dictation-dot" aria-hidden="true"></span>
          <span id="dictation-status-text"></span>
        </div>
        <div id="attachment-area" class="attachment-area" hidden>
          <div id="attachment-chips" class="attachment-chips"></div>
          <div id="attachment-status" class="attachment-status" hidden>
            <span class="spinner"></span>
            <span id="attachment-status-text"></span>
          </div>
        </div>
        <div class="composer-row">
          <button type="button" id="attach-button" class="attach-button" data-action="attach-image" aria-label="Escolher imagem da galeria ou câmera" title="Escolher imagem">${ICONS.image}</button>
          <button type="button" id="paste-button" class="attach-button" data-action="paste-image" aria-label="Colar imagem da área de transferência" title="Colar imagem">${ICONS.clipboard}</button>
          <input type="file" id="image-input" accept="image/*" multiple hidden />
          <button type="button" id="stop-button" class="stop-button" data-action="stop" aria-label="Interromper o turno atual" title="Interromper" hidden>${ICONS.stop}</button>
          <textarea id="composer-input" rows="1" placeholder="Escreva uma mensagem…" enterkeyhint="enter" aria-label="Mensagem"></textarea>
          <button type="button" id="dictation-button" class="attach-button dictation-button" data-action="toggle-dictation" aria-label="Ditar mensagem por voz" title="Ditar mensagem por voz" aria-pressed="false">${ICONS.mic}</button>
          <button type="submit" id="send-button" class="send-button" aria-label="Enviar mensagem" title="Enviar">${ICONS.send}</button>
        </div>
      </form>
    </div>`
  const input = document.getElementById('composer-input')
  if (input) {
    input.value = draft
    requestAnimationFrame(() => autoGrowComposer(input))
  }
}

function userBubbleHtml(item) {
  return `<div class="bubble-user">${escapeHtml(item.prompt)}</div>`
}

function thinkingCardHtml(session, sessionStatus) {
  const lines =
    app.screen && app.screen.handle === app.chat ? activityTail(app.screen.lines, 16) : []
  const activityHtml = lines.length
    ? `<div class="activity-box"><pre>${escapeHtml(lines.join('\n'))}</pre></div>`
    : `<div class="activity-box"><pre>${
        app.screenError
          ? escapeHtml(app.screenError)
          : !app.reachable
            ? 'Sem conexão com o Saker Pocket. Tentando reconectar…'
            : 'Lendo a atividade no PC…'
      }</pre></div>`
  const startedAt =
    session.stateStartedAt ||
    (Array.isArray(session.history) ? session.history.at(-1)?.startedAt : null)
  const elapsed = formatElapsed(startedAt)
  const waiting = sessionStatus === 'waiting'
  const waitingWithPrompt = waiting && Boolean(activePromptFor(session))
  const waitingLabel = waitingWithPrompt
    ? 'Aguardando sua resposta'
    : waiting
      ? 'Aguardando no PC'
      : 'Trabalhando agora…'
  return `<div class="thinking-card">
    <div class="thinking-head">
      <span class="spinner"></span>
      <span>${waitingLabel}</span>
      ${elapsed ? `<span class="elapsed">há ${escapeHtml(elapsed)}</span>` : ''}
    </div>
    ${activityHtml}
    <div class="thinking-foot">
      <span>${escapeHtml(agentName(session.agentType))}${session.model ? ` · ${escapeHtml(session.model)}` : ''}</span>
      <button type="button" class="text-button" data-action="open-terminal">Abrir terminal ${ICONS.chevronRight}</button>
    </div>
  </div>`
}

function offlineBannerHtml() {
  if (!app.reachable) {
    return `<div class="banner" style="margin: 0"><span class="spinner"></span><div class="banner-text">Sem conexão com o Saker Pocket.<small>Tentando reconectar…</small></div></div>`
  }
  if (app.serverState && !app.serverState.connected) {
    return `<div class="banner" style="margin: 0"><span class="status-dot" data-tone="offline"></span><div class="banner-text">${app.serverState.stale ? 'Saker sem conexão. Mostrando os últimos dados.' : 'Saker sem conexão.'}<small>${escapeHtml(app.serverState.error || 'Verifique se o app Saker está aberto no PC.')}</small></div></div>`
  }
  return ''
}

function activeTranscript() {
  const transcript = app.transcript
  return transcript && transcript.handle === app.chat ? transcript : null
}

function conversationInfoHtml(session) {
  const transcript = activeTranscript()
  const bits = [agentName(session.agentType)]
  if (session.model) {
    bits.push(session.model)
  }
  if (transcript?.available && transcript.messages.length > 0) {
    bits.push(
      `${transcript.messages.length}${transcript.hasMore ? '+' : ''} mensagem${transcript.messages.length === 1 ? '' : 's'}`
    )
  } else if (transcript?.available && (transcript.hiddenCount ?? 0) > 0) {
    bits.push('mensagens apagadas do celular')
  } else if (Array.isArray(session.history) && session.history.length > 0) {
    bits.push(`${session.history.length} pedido${session.history.length === 1 ? '' : 's'}`)
  }
  if (session.updatedAt) {
    bits.push(`atualizado ${formatRelative(session.updatedAt)}`)
  }
  return `<div class="chat-info">${escapeHtml(bits.join(' · '))}</div>`
}

function buildTranscriptTimeline(messages) {
  const items = []
  const pendingTools = []
  const addToolCall = (block, message, blockIndex) => {
    const inputText = typeof block.inputText === 'string' ? block.inputText : ''
    const preview =
      typeof block.inputPreview === 'string' && block.inputPreview
        ? block.inputPreview
        : inputText.replace(/\s+/g, ' ').slice(0, 240)
    const item = {
      kind: 'tool',
      detailId: `tool:${message.id}:${block.callId || blockIndex}:${items.length}`,
      callId: typeof block.callId === 'string' ? block.callId : null,
      name: typeof block.name === 'string' && block.name ? block.name : 'tool',
      preview,
      inputText,
      output: null,
      isError: false,
      pending: true,
      timestamp: message.timestamp
    }
    items.push(item)
    pendingTools.push(item)
  }
  const addToolResult = (block, message, blockIndex) => {
    const output = typeof block.output === 'string' ? block.output : String(block.output ?? '')
    const isError = block.isError === true
    let target = null
    if (typeof block.callId === 'string' && block.callId) {
      const exactIndex = pendingTools.findIndex((item) => item.callId === block.callId)
      if (exactIndex !== -1) {
        target = pendingTools.splice(exactIndex, 1)[0]
      }
    }
    if (!target) {
      target = pendingTools.shift() || null
    }
    if (target) {
      target.output = output
      target.isError = isError
      target.pending = false
      return
    }
    items.push({
      kind: 'result',
      detailId: `result:${message.id}:${blockIndex}:${items.length}`,
      output,
      isError,
      timestamp: message.timestamp
    })
  }
  for (const message of messages) {
    const role = message.role || 'assistant'
    const blocks = Array.isArray(message.blocks) ? message.blocks : []
    if (role === 'reasoning') {
      const text = blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text || '')
        .join('\n\n')
        .trim()
      if (text) {
        items.push({
          kind: 'reasoning',
          detailId: `reasoning:${message.id}`,
          text,
          timestamp: message.timestamp
        })
      }
      continue
    }
    if (role === 'user') {
      const texts = blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text || '')
        .filter((text) => text.trim().length > 0)
      const hasImage = blocks.some((block) => block.type === 'image-ref')
      if (texts.length > 0 || hasImage) {
        items.push({
          kind: 'user',
          id: `user:${message.id}`,
          messageId: message.id,
          text: texts.join('\n\n'),
          hasImage,
          timestamp: message.timestamp
        })
      }
      continue
    }
    if (role === 'system') {
      const text = blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text || '')
        .join('\n\n')
        .trim()
      if (text) {
        items.push({
          kind: 'system',
          id: `system:${message.id}`,
          text,
          tone: null,
          timestamp: message.timestamp
        })
      }
      continue
    }
    blocks.forEach((block, blockIndex) => {
      if (!block || typeof block !== 'object') {
        return
      }
      if (block.type === 'text') {
        const text = typeof block.text === 'string' ? block.text : ''
        if (!text.trim()) {
          return
        }
        const isStatusBlock =
          message.role === 'tool' ||
          block.presentation === 'status' ||
          Boolean(block.forkedFrom) ||
          Boolean(block.contextClear) ||
          (typeof block.tone === 'string' && block.tone !== 'normal' && block.tone !== 'default')
        if (isStatusBlock) {
          items.push({
            kind: 'system',
            id: `system:${message.id}:${blockIndex}`,
            text,
            tone: typeof block.tone === 'string' ? block.tone : null,
            timestamp: message.timestamp
          })
        } else {
          items.push({
            kind: 'assistant',
            id: `assistant:${message.id}:${blockIndex}`,
            text,
            timestamp: message.timestamp
          })
        }
        return
      }
      if (block.type === 'tool-call') {
        addToolCall(block, message, blockIndex)
        return
      }
      if (block.type === 'tool-result') {
        addToolResult(block, message, blockIndex)
        return
      }
      if (block.type === 'image-ref') {
        items.push({
          kind: 'image',
          id: `image:${message.id}:${blockIndex}`,
          alt: typeof block.alt === 'string' && block.alt ? block.alt : 'Imagem anexada',
          timestamp: message.timestamp
        })
        return
      }
      if (block.type === 'subagent-group' || block.type === 'subagent') {
        const singleAgent = block.type === 'subagent' ? block : null
        const agents =
          block.type === 'subagent-group' && Array.isArray(block.agents)
            ? block.agents
            : singleAgent
              ? [singleAgent]
              : []
        if (agents.length > 0) {
          items.push({
            kind: 'subagents',
            id: `subagents:${message.id}:${blockIndex}`,
            agents,
            timestamp: message.timestamp
          })
        }
        return
      }
      if (block.type === 'background-task') {
        items.push({
          kind: 'background',
          id: `background:${message.id}:${blockIndex}`,
          label: typeof block.label === 'string' ? block.label : 'Tarefa em segundo plano',
          state: typeof block.state === 'string' ? block.state : 'unknown',
          summary: typeof block.summary === 'string' ? block.summary : '',
          timestamp: message.timestamp
        })
      }
    })
  }
  return items
}

function detailOpenFor(detailId, defaultOpen) {
  if (app.transcriptDetailState.has(detailId)) {
    return app.transcriptDetailState.get(detailId) === true
  }
  return defaultOpen
}

function formatSubagentOperation(operation) {
  if (!operation || typeof operation !== 'object') {
    return ''
  }
  const tool = typeof operation.toolName === 'string' ? operation.toolName : ''
  const input = typeof operation.input === 'string' ? operation.input : ''
  return [tool, input].filter(Boolean).join(' ')
}

function transcriptItemHtml(item, flags) {
  if (item.kind === 'user') {
    const canDelete = typeof item.messageId === 'string' && item.messageId.length > 0
    return `<div class="t-row t-user" data-message-id="${escapeHtml(item.messageId || '')}">
      ${item.text ? `<div class="bubble-user">${escapeHtml(item.text)}</div>` : ''}
      ${item.hasImage ? `<div class="image-note"><span class="image-note-icon">${ICONS.image}</span><span>Imagem anexada</span></div>` : ''}
      ${
        canDelete
          ? `<div class="t-user-actions">
              ${item.timestamp ? `<span class="t-user-time">${escapeHtml(formatClock(item.timestamp))}</span>` : ''}
              <button type="button" class="message-delete-button" data-action="delete-message" data-message-id="${escapeHtml(item.messageId)}" aria-label="Apagar esta mensagem do chat" title="Apagar do chat" ${app.hidingMessageId === item.messageId ? 'disabled' : ''}>${ICONS.trash}<span>${app.hidingMessageId === item.messageId ? 'Apagando…' : 'Apagar'}</span></button>
            </div>`
          : ''
      }
    </div>`
  }
  if (item.kind === 'assistant') {
    return `${item.timestamp ? `<div class="bubble-meta"><span>${escapeHtml(formatClock(item.timestamp))}</span></div>` : ''}<div class="bubble-assistant">${renderMarkdown(item.text)}</div>`
  }
  if (item.kind === 'reasoning') {
    const open = detailOpenFor(item.detailId, flags.openReasoning)
    return `<details class="reasoning-card" data-detail-id="${escapeHtml(item.detailId)}"${open ? ' open' : ''}>
      <summary>
        <span class="detail-caret" aria-hidden="true">▸</span>
        <span class="detail-label">Pensamento</span>
        ${item.timestamp ? `<span class="t-time">${escapeHtml(formatClock(item.timestamp))}</span>` : ''}
      </summary>
      <div class="reasoning-body">${escapeHtml(item.text)}</div>
    </details>`
  }
  if (item.kind === 'tool' || item.kind === 'result') {
    const open = detailOpenFor(item.detailId, flags.openToolIds.has(item.detailId))
    const isResultOnly = item.kind === 'result'
    const name = isResultOnly ? 'resultado' : item.name
    const isShell = /^(shell|bash|exec|command|cmd)$/i.test(name)
    const preview = isResultOnly
      ? (item.output || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      : item.preview || ''
    const commandText = isResultOnly ? '' : item.inputText || item.preview || ''
    const commandBlock = commandText
      ? `<pre class="tool-command">${escapeHtml(isShell ? `$ ${commandText}` : commandText)}</pre>`
      : ''
    const stateBadge = isResultOnly
      ? item.isError
        ? '<span class="tool-state is-error">erro</span>'
        : ''
      : item.pending
        ? '<span class="tool-state is-working">rodando…</span>'
        : item.isError
          ? '<span class="tool-state is-error">erro</span>'
          : '<span class="tool-state is-ok">ok</span>'
    return `<details class="tool-card${item.isError ? ' is-error' : ''}" data-detail-id="${escapeHtml(item.detailId)}"${open ? ' open' : ''}>
      <summary>
        <span class="detail-caret" aria-hidden="true">▸</span>
        <span class="tool-name">${escapeHtml(name)}</span>
        <span class="tool-preview">${escapeHtml(preview)}</span>
        ${stateBadge}
      </summary>
      <div class="tool-body">
        ${commandBlock}
        ${
          isResultOnly
            ? `<pre class="tool-output${item.isError ? ' is-error' : ''}">${escapeHtml(item.output || '(sem saída)')}</pre>`
            : item.output !== null && item.output !== undefined
              ? `<pre class="tool-output${item.isError ? ' is-error' : ''}">${escapeHtml(item.output || '(sem saída)')}</pre>`
              : '<div class="tool-pending">Executando…</div>'
        }
      </div>
    </details>`
  }
  if (item.kind === 'system') {
    return `<div class="system-note${item.tone === 'error' ? ' is-error' : ''}">${escapeHtml(item.text)}</div>`
  }
  if (item.kind === 'image') {
    return `<div class="image-note"><span class="image-note-icon">${ICONS.image}</span><span>${escapeHtml(item.alt)}</span></div>`
  }
  if (item.kind === 'subagents') {
    const agents = Array.isArray(item.agents) ? item.agents : []
    const rows = agents
      .map((agent) => {
        const operation = formatSubagentOperation(agent.operation)
        const tokens = Number.isFinite(agent.tokens)
          ? `${Intl.NumberFormat('pt-BR').format(agent.tokens)} tokens`
          : ''
        const metaBits = [operation, agent.model, tokens].filter(Boolean)
        return `<div class="subagent-row">
          <span class="subagent-dot" data-state="${escapeHtml(agent.state || 'idle')}"></span>
          <div class="subagent-body">
            <div class="subagent-top">
              <span class="subagent-label">${escapeHtml(agent.label || 'Subagente')}</span>
              <span class="subagent-state">${escapeHtml(agent.state || 'idle')}</span>
            </div>
            ${metaBits.length > 0 ? `<div class="subagent-meta">${escapeHtml(metaBits.join(' · '))}</div>` : ''}
          </div>
        </div>`
      })
      .join('')
    return `<div class="subagent-card"><div class="subagent-head">${agents.length} subagente${agents.length === 1 ? '' : 's'}</div>${rows}</div>`
  }
  if (item.kind === 'background') {
    const summary = item.summary ? ` · ${item.summary}` : ''
    return `<div class="system-note">Tarefa em segundo plano: ${escapeHtml(item.label)} (${escapeHtml(item.state)})${escapeHtml(summary)}</div>`
  }
  return ''
}

function workingFooterHtml(session) {
  if (session.status !== 'working' && session.status !== 'waiting') {
    return ''
  }
  const waiting = session.status === 'waiting'
  const waitingWithPrompt = waiting && Boolean(activePromptFor(session))
  const label = waitingWithPrompt
    ? 'Aguardando sua resposta'
    : waiting
      ? 'Aguardando no PC'
      : 'Trabalhando agora…'
  const startedAt =
    session.stateStartedAt ||
    (Array.isArray(session.history) ? session.history.at(-1)?.startedAt : null)
  const elapsed = formatElapsed(startedAt)
  return `<div class="working-footer">
    <span class="spinner"></span>
    <span class="working-label">${label}</span>
    ${elapsed ? `<span class="elapsed">há ${escapeHtml(elapsed)}</span>` : ''}
    <button type="button" class="text-button" data-action="open-terminal">Terminal ${ICONS.chevronRight}</button>
  </div>`
}

function renderTranscriptTimeline(transcript, session) {
  const items = buildTranscriptTimeline(transcript.messages || [])
  const working = session.status === 'working' || session.status === 'waiting'
  let lastReasoningIndex = -1
  let lastToolIndex = -1
  items.forEach((item, index) => {
    if (item.kind === 'reasoning') {
      lastReasoningIndex = index
    }
    if (item.kind === 'tool' || item.kind === 'result') {
      lastToolIndex = index
    }
  })
  const openToolIds = new Set()
  for (const item of items) {
    if ((item.kind === 'tool' || item.kind === 'result') && item.isError) {
      openToolIds.add(item.detailId)
    }
  }
  if (lastToolIndex !== -1) {
    const lastItem = items[lastToolIndex]
    if (working || lastItem.pending || lastItem.isError) {
      openToolIds.add(lastItem.detailId)
    }
  }
  const parts = []
  const olderLimited = transcript.messages.length >= 300
  if (transcript.hasMore && !olderLimited) {
    parts.push(
      `<button type="button" class="secondary-button transcript-load-older" data-action="load-older-transcript" ${transcript.loadingOlder ? 'disabled' : ''}>${transcript.loadingOlder ? 'Carregando mensagens anteriores…' : 'Carregar mensagens anteriores'}</button>`
    )
  } else if (transcript.loadedOlder && !transcript.hasMore) {
    parts.push('<p class="transcript-edge-note">Início da conversa</p>')
  }
  if (transcript.olderError) {
    parts.push(
      `<p class="form-error transcript-error" role="alert">${escapeHtml(transcript.olderError)}</p>`
    )
  }
  if (items.length === 0 && (transcript.hiddenCount ?? 0) > 0) {
    parts.push('<p class="bubble-note">Mensagens apagadas do Saker Pocket.</p>')
  }
  items.forEach((item, index) => {
    parts.push(
      transcriptItemHtml(item, {
        openReasoning: index === lastReasoningIndex && working,
        openToolIds
      })
    )
  })
  if (working) {
    parts.push(workingFooterHtml(session))
  }
  return parts.join('')
}

function conversationHtml(session) {
  if (!session) {
    return `<div class="empty-state">
      <h2>Esse chat não está aberto</h2>
      <p>Ele pode ter sido fechado no Saker. Volte para a lista de projetos para escolher outro chat.</p>
      <button type="button" class="secondary-button" data-action="back">Voltar para os projetos</button>
    </div>`
  }
  const history = Array.isArray(session.history) ? session.history : []
  const previous = history.slice(0, -1)
  const latest = history.length > 0 ? history.at(-1) : null
  const working = session.status === 'working' || session.status === 'waiting'
  const parts = []
  const offline = offlineBannerHtml()
  if (offline) {
    parts.push(offline)
  }
  parts.push(conversationInfoHtml(session))
  const transcript = activeTranscript()
  if (
    transcript?.available &&
    (transcript.messages.length > 0 ||
      (transcript.hiddenCount ?? 0) > 0 ||
      transcript.hasMore === true ||
      transcript.loadedOlder === true ||
      transcript.loadingOlder === true)
  ) {
    parts.push(renderTranscriptTimeline(transcript, session))
    return parts.join('')
  }

  if (previous.length > 0) {
    if (app.showHistory) {
      for (const item of previous) {
        parts.push(userBubbleHtml(item))
      }
      parts.push(
        `<button type="button" class="history-toggle" data-action="toggle-history">Ocultar pedidos anteriores ${ICONS.chevronUp}</button>`
      )
    } else {
      parts.push(
        `<button type="button" class="history-toggle" data-action="toggle-history">Mostrar ${previous.length} pedido${previous.length === 1 ? '' : 's'} anterior${previous.length === 1 ? '' : 'es'} ${ICONS.chevronDown}</button>`
      )
    }
  }

  if (latest) {
    parts.push(userBubbleHtml(latest))
  } else if (session.prompt) {
    parts.push(userBubbleHtml({ prompt: session.prompt }))
  }

  if (working) {
    parts.push(thinkingCardHtml(session, session.status))
  } else if (session.lastAssistantMessage) {
    parts.push(
      `<div class="bubble-meta">
        <span>${escapeHtml(agentName(session.agentType))}</span>
        ${session.updatedAt ? `<span>·</span><span>${escapeHtml(formatClock(session.updatedAt))}</span>` : ''}
      </div>
      <div class="bubble-assistant">${renderMarkdown(session.lastAssistantMessage)}</div>`
    )
  } else if (!latest) {
    parts.push(
      `<p class="bubble-note">${
        session.agentType && session.agentType !== 'terminal'
          ? 'Nenhuma resposta registrada ainda. Abra o terminal para ver o conteúdo desta sessão.'
          : 'Este terminal está aberto. Use a aba Terminal ao vivo para acompanhar e enviar comandos.'
      }</p>`
    )
  } else if (session.prompt) {
    parts.push(
      `<p class="bubble-note">O agente ainda não registrou uma resposta final. Abra o terminal para ver o conteúdo desta sessão.</p>`
    )
  } else {
    parts.push(
      `<p class="bubble-note">Este terminal está aberto. Use a aba Terminal ao vivo para acompanhar e enviar comandos.</p>`
    )
  }
  return parts.join('')
}

function updateJumpButton() {
  const button = document.getElementById('jump-bottom')
  if (!button) {
    return
  }
  const show = app.view === 'route' && app.route.name === 'chat' && !app.followBottom
  if (button.hidden === !show) {
    return
  }
  button.hidden = !show
}

function applyChatScroll({ previousTop, fromBottom, follow }) {
  const computeTop = (element) => {
    if (follow) {
      return element.scrollHeight
    }
    const maxTop = Math.max(0, element.scrollHeight - element.clientHeight)
    if (typeof fromBottom === 'number') {
      return Math.max(0, Math.min(maxTop, element.scrollHeight - fromBottom))
    }
    return Math.min(previousTop, maxTop)
  }
  const scroller = document.getElementById('chat-body')
  if (!scroller) {
    app.suppressScroll = false
    return
  }
  scroller.scrollTop = computeTop(scroller)
  updateJumpButton()
  requestAnimationFrame(() => {
    const current = document.getElementById('chat-body')
    if (current) {
      current.scrollTop = computeTop(current)
    }
    app.suppressScroll = false
    updateJumpButton()
  })
}

function scrollChatToBottom(forceFollow = true) {
  if (forceFollow) {
    app.followBottom = true
  }
  const scroller = document.getElementById('chat-body')
  if (!scroller) {
    return
  }
  app.suppressScroll = true
  scroller.scrollTop = scroller.scrollHeight
  updateJumpButton()
  requestAnimationFrame(() => {
    const current = document.getElementById('chat-body')
    if (current && app.followBottom) {
      current.scrollTop = current.scrollHeight
    }
    app.suppressScroll = false
    updateJumpButton()
  })
}

function autoGrowComposer(input) {
  if (!input) {
    return
  }
  input.style.height = 'auto'
  const next = Math.min(136, Math.max(42, input.scrollHeight))
  input.style.height = `${next}px`
}

function renderComposerError() {
  const errorEl = document.getElementById('composer-error')
  if (!errorEl) {
    return
  }
  const message = app.composerError || ''
  if (errorEl.textContent !== message) {
    errorEl.textContent = message
  }
  errorEl.hidden = !message
}

function speechRecognitionCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function joinSpeechChunks(parts) {
  return parts
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ')
}

function readSpeechTranscript(event) {
  const finals = []
  const interims = []
  const results = event?.results ?? []
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index]
    const text = result?.[0]?.transcript ?? ''
    if (!String(text).trim()) {
      continue
    }
    if (result.isFinal) {
      finals.push(text)
    } else {
      interims.push(text)
    }
  }
  return {
    finalText: joinSpeechChunks(finals),
    interimText: joinSpeechChunks(interims)
  }
}

function speechErrorMessage(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Permita o microfone para usar o ditado.'
    case 'audio-capture':
      return 'Não encontrei um microfone disponível neste celular.'
    case 'network':
      return 'O ditado precisou de internet e não conseguiu conectar. Tente de novo.'
    case 'language-not-supported':
      return 'O ditado em português não está disponível neste navegador.'
    case 'no-speech':
      return 'Não ouvi nenhuma fala. Toque no microfone e tente de novo.'
    default:
      return 'Não consegui ouvir. Tente de novo.'
  }
}

function updateDictationStatus() {
  const status = document.getElementById('dictation-status')
  const labelEl = document.getElementById('dictation-status-text')
  const button = document.getElementById('dictation-button')
  if (!status || !labelEl) {
    return
  }
  const active = app.dictating || app.dictationStarting || app.dictationStopping
  let label = ''
  if (app.dictationStopping) {
    label = 'Finalizando o ditado…'
  } else if (app.dictationStarting) {
    label = 'Abrindo o microfone…'
  } else if (app.dictating) {
    label = 'Ouvindo… fale agora'
  }
  if (labelEl.textContent !== label) {
    labelEl.textContent = label
  }
  const hidden = !label
  if (status.hidden !== hidden) {
    status.hidden = hidden
  }
  if (button) {
    button.classList.toggle('is-recording', active)
    const ariaLabel = active ? 'Parar ditado' : 'Ditar mensagem por voz'
    if (button.getAttribute('aria-label') !== ariaLabel) {
      button.setAttribute('aria-label', ariaLabel)
      button.title = ariaLabel
    }
    const pressed = active ? 'true' : 'false'
    if (button.getAttribute('aria-pressed') !== pressed) {
      button.setAttribute('aria-pressed', pressed)
    }
  }
}

function detachDictationHandlers(state) {
  const recognition = state?.recognition
  if (!recognition) {
    return
  }
  recognition.onstart = null
  recognition.onresult = null
  recognition.onerror = null
  recognition.onend = null
}

function finishDictationState(state, { update = true } = {}) {
  if (!state) {
    return
  }
  if (state.stopTimer) {
    clearTimeout(state.stopTimer)
    state.stopTimer = null
  }
  detachDictationHandlers(state)
  if (app.dictation === state) {
    app.dictation = null
  }
  app.dictating = false
  app.dictationStarting = false
  app.dictationStopping = false
  if (update && app.view === 'route' && app.route.name === 'chat') {
    updateComposerControls()
  }
}

function cancelDictation({ abort = true, update = true } = {}) {
  const state = app.dictation
  app.dictating = false
  app.dictationStarting = false
  app.dictationStopping = false
  if (!state) {
    return
  }
  finishDictationState(state, { update })
  if (abort) {
    try {
      state.recognition.abort()
    } catch {
      // ignore abort failures
    }
  }
}

function applyDictatedText(state, spoken) {
  if (!state || app.chat !== state.handle) {
    return
  }
  const input = document.getElementById('composer-input')
  if (!input) {
    return
  }
  const nextValue = `${state.baseValue}${spoken ? state.spacer + spoken : ''}`
  if (input.value !== nextValue) {
    input.value = nextValue
    app.drafts.set(state.handle, nextValue)
    autoGrowComposer(input)
  }
  updateComposerControls()
}

function startDictation() {
  const handle = app.chat
  const input = document.getElementById('composer-input')
  const session = getActiveSession()
  if (!handle || !input || !session || app.sending) {
    return
  }
  if (!session.connected || !session.writable || !app.reachable) {
    app.composerError = 'Este chat não aceita mensagens agora.'
    renderComposerError()
    return
  }
  if (activePromptFor(session)) {
    app.composerError = 'Responda acima antes de ditar.'
    renderComposerError()
    return
  }
  const Recognition = speechRecognitionCtor()
  if (!Recognition) {
    app.composerError =
      'Este navegador não tem ditado por voz. Use o microfone do teclado do celular para falar no campo de mensagem.'
    renderComposerError()
    return
  }
  if (app.dictation) {
    cancelDictation()
  }
  let recognition
  try {
    recognition = new Recognition()
  } catch {
    app.composerError = 'Não consegui iniciar o ditado. Tente de novo.'
    renderComposerError()
    return
  }
  const baseValue = input.value
  const state = {
    handle,
    recognition,
    baseValue,
    spacer: baseValue.length > 0 && !/\s$/.test(baseValue) ? ' ' : '',
    stoppedByUser: false,
    stopTimer: null,
    sawText: false,
    errorMessage: ''
  }
  app.dictation = state
  app.dictating = false
  app.dictationStarting = true
  app.dictationStopping = false
  app.composerError = ''
  renderComposerError()
  recognition.lang = 'pt-BR'
  recognition.continuous = true
  recognition.interimResults = true
  recognition.maxAlternatives = 1
  recognition.onstart = () => {
    if (app.dictation !== state) {
      return
    }
    app.dictationStarting = false
    app.dictating = true
    updateComposerControls()
  }
  recognition.onresult = (event) => {
    if (app.dictation !== state) {
      return
    }
    const { finalText, interimText } = readSpeechTranscript(event)
    const spoken = joinSpeechChunks([finalText, interimText])
    if (spoken) {
      state.sawText = true
    }
    applyDictatedText(state, spoken)
  }
  recognition.onerror = (event) => {
    if (app.dictation !== state) {
      return
    }
    const code = typeof event?.error === 'string' ? event.error : ''
    if (code === 'aborted') {
      return
    }
    if (code === 'no-speech' && state.sawText) {
      return
    }
    state.errorMessage = speechErrorMessage(code)
  }
  recognition.onend = () => {
    if (app.dictation !== state) {
      return
    }
    const noSpeech = !state.sawText && !state.stoppedByUser && !state.errorMessage
    const message =
      state.errorMessage ||
      (noSpeech ? 'Não ouvi nenhuma fala. Toque no microfone e tente de novo.' : '')
    finishDictationState(state)
    if (message && app.chat === handle) {
      app.composerError = message
      renderComposerError()
    }
  }
  updateComposerControls()
  try {
    recognition.start()
  } catch {
    finishDictationState(state)
    app.composerError = 'Não consegui iniciar o ditado. Tente de novo.'
    renderComposerError()
  }
}

function stopDictation() {
  const state = app.dictation
  if (!state || app.dictationStopping) {
    return
  }
  if (!app.dictating) {
    finishDictationState(state)
    try {
      state.recognition.abort()
    } catch {
      // ignore abort failures
    }
    return
  }
  state.stoppedByUser = true
  app.dictationStopping = true
  try {
    state.recognition.stop()
  } catch {
    finishDictationState(state)
    return
  }
  state.stopTimer = setTimeout(() => {
    if (app.dictation !== state) {
      return
    }
    state.stopTimer = null
    finishDictationState(state)
    try {
      state.recognition.abort()
    } catch {
      // ignore abort failures
    }
  }, 2500)
  updateComposerControls()
}

function toggleDictation() {
  if (app.dictationStopping) {
    return
  }
  if (app.dictating || app.dictationStarting) {
    stopDictation()
    return
  }
  startDictation()
}

function updateAttachmentUi(session = getActiveSession()) {
  const area = document.getElementById('attachment-area')
  const chips = document.getElementById('attachment-chips')
  const status = document.getElementById('attachment-status')
  const statusText = document.getElementById('attachment-status-text')
  if (!area || !chips || !status) {
    return
  }
  const showArea = app.attachedImages.length > 0 || app.attachmentBusy
  if (area.hidden === showArea) {
    area.hidden = !showArea
  }
  const canRemove =
    Boolean(session && session.connected && session.writable && app.reachable) &&
    !app.attachmentBusy &&
    !app.sending &&
    !activePromptFor(session)
  const chipsHtml = app.attachedImages
    .map(
      (image) =>
        `<span class="attachment-chip" title="${escapeHtml(`Imagem anexada ao chat: ${image.name}`)}"><img src="${escapeHtml(image.previewUrl)}" alt="" /><span class="attachment-chip-name">${escapeHtml(image.name)}</span><button type="button" class="attachment-chip-remove" data-action="remove-attachment" data-attachment-id="${escapeHtml(image.id)}" aria-label="${escapeHtml(`Remover imagem ${image.name}`)}" title="Remover imagem" ${canRemove ? '' : 'disabled'}>${ICONS.close}</button></span>`
    )
    .join('')
  if (chipsHtml !== app.lastAttachmentHtml) {
    chips.innerHTML = chipsHtml
    app.lastAttachmentHtml = chipsHtml
  }
  if (status.hidden === app.attachmentBusy) {
    status.hidden = !app.attachmentBusy
  }
  if (statusText) {
    const text = app.attachmentBusyLabel || 'Enviando imagem…'
    if (statusText.textContent !== text) {
      statusText.textContent = text
    }
  }
}

function updateComposerControls(session = getActiveSession()) {
  const input = document.getElementById('composer-input')
  if (!input) {
    return
  }
  const usable = Boolean(session && session.connected && session.writable && app.reachable)
  const activePrompt = activePromptFor(session)
  input.disabled = !usable || app.sending || Boolean(activePrompt)
  let placeholder
  if (activePrompt) {
    placeholder = 'Responda acima primeiro'
  } else if (!usable) {
    placeholder = session ? 'Este chat não aceita mensagens agora' : 'Chat indisponível'
  } else if (app.dictating || app.dictationStarting) {
    placeholder = 'Ouvindo… fale agora'
  } else if (app.attachedImages.length > 0) {
    placeholder = 'Escreva uma legenda…'
  } else {
    placeholder = 'Escreva uma mensagem…'
  }
  if (input.placeholder !== placeholder) {
    input.placeholder = placeholder
  }
  const ariaLabel = session ? `Mensagem para ${session.title}` : 'Mensagem'
  if (input.getAttribute('aria-label') !== ariaLabel) {
    input.setAttribute('aria-label', ariaLabel)
  }

  for (const controlId of ['attach-button', 'paste-button']) {
    const control = document.getElementById(controlId)
    if (control) {
      control.disabled = !usable || app.sending || app.attachmentBusy || Boolean(activePrompt)
    }
  }
  const dictationButton = document.getElementById('dictation-button')
  if (dictationButton) {
    const dictationActive = app.dictating || app.dictationStarting || app.dictationStopping
    dictationButton.disabled =
      !dictationActive && (!usable || app.sending || app.attachmentBusy || Boolean(activePrompt))
  }

  const sendButton = document.getElementById('send-button')
  if (sendButton) {
    const busy = app.sending
    const hasText = input.value.trim().length > 0
    const hasImages = app.attachedImages.length > 0
    sendButton.disabled =
      busy || !usable || app.attachmentBusy || Boolean(activePrompt) || (!hasText && !hasImages)
    const iconState = busy ? 'busy' : 'idle'
    if (sendButton.dataset.iconState !== iconState) {
      sendButton.dataset.iconState = iconState
      sendButton.innerHTML = busy ? '<span class="send-spinner"></span>' : ICONS.send
    }
    sendButton.setAttribute('aria-busy', busy ? 'true' : 'false')
  }

  const stopButton = document.getElementById('stop-button')
  if (stopButton) {
    const working = Boolean(
      session && (session.status === 'working' || session.status === 'waiting')
    )
    stopButton.hidden = !working
    stopButton.disabled = app.interrupting || !usable
  }
  renderComposerError()
  updateAttachmentUi(session)
  updateDictationStatus()
}

function promptSelectionState(qi) {
  if (!app.promptSelections[qi]) {
    app.promptSelections[qi] = { indices: [], other: '' }
  }
  return app.promptSelections[qi]
}

function promptErrorHtml() {
  return app.promptError
    ? `<p class="form-error prompt-error" role="alert">${escapeHtml(app.promptError)}</p>`
    : ''
}

function promptOptionButtonHtml(qi, option, index, multiMode, disabled) {
  const state = promptSelectionState(qi)
  const selected = state.indices.includes(index)
  const action = multiMode ? 'prompt-toggle' : 'prompt-pick'
  const pressed = multiMode ? ` aria-pressed="${selected ? 'true' : 'false'}"` : ''
  const selectedClass = selected ? ' is-selected' : ''
  return `<button type="button" class="prompt-option${selectedClass}" data-action="${action}" data-qi="${qi}" data-index="${index}"${pressed} ${disabled ? 'disabled' : ''}>
    <span class="prompt-option-num">${index + 1}</span>
    <span class="prompt-option-body">
      <span class="prompt-option-label">${escapeHtml(option.label)}</span>
      ${option.description ? `<span class="prompt-option-desc">${escapeHtml(option.description)}</span>` : ''}
    </span>
  </button>`
}

function promptDockHtml(prompt, usable) {
  const disabled = app.promptSubmitting || !usable
  const disabledAttr = disabled ? 'disabled' : ''
  const badge = prompt.kind === 'approval' ? 'Permissão' : 'Pergunta'
  const stepLabel = app.promptSubmitting
    ? 'Enviando resposta…'
    : prompt.kind === 'approval'
      ? 'O agente precisa de uma resposta'
      : (prompt.questions?.length ?? 0) > 1
        ? `${prompt.questions.length} perguntas`
        : 'O agente precisa de uma resposta'
  const busySpinner = app.promptSubmitting ? '<span class="spinner"></span>' : ''
  const closeButton =
    prompt.kind === 'question'
      ? `<button type="button" class="prompt-close" data-action="prompt-cancel" aria-label="Cancelar pergunta" title="Cancelar" ${disabledAttr}>${ICONS.close}</button>`
      : ''

  if (prompt.kind === 'approval') {
    const options = prompt.options ?? []
    const inlineRow = options.length > 0 && options.length <= 2
    return `<div class="prompt-card">
      <div class="prompt-head">
        <span class="prompt-badge">${badge}</span>
        <span class="prompt-step-label">${escapeHtml(stepLabel)}</span>
        ${busySpinner}
      </div>
      <div class="prompt-title">${escapeHtml(prompt.title)}</div>
      ${prompt.subtitle ? `<pre class="prompt-detail">${escapeHtml(prompt.subtitle)}</pre>` : ''}
      <div class="prompt-options ${inlineRow ? 'prompt-options-row' : ''}">
        ${options
          .map((option) => {
            const primary = option.id === 'allow' || option.id === 'trust'
            return `<button type="button" class="prompt-option${inlineRow ? ' prompt-option-inline' : ''}${primary ? ' is-primary' : ''}" data-action="prompt-option" data-option-id="${escapeHtml(option.id)}" ${disabledAttr}>${escapeHtml(option.label)}</button>`
          })
          .join('')}
      </div>
      ${promptErrorHtml()}
    </div>`
  }

  const questions = prompt.questions ?? []
  const single = questions.length === 1 && !questions[0]?.multiSelect
  if (single) {
    const question = questions[0]
    const state = promptSelectionState(0)
    return `<div class="prompt-card">
      <div class="prompt-head">
        <span class="prompt-badge">${badge}</span>
        <span class="prompt-step-label">${escapeHtml(stepLabel)}</span>
        ${busySpinner}
        ${closeButton}
      </div>
      ${question.header ? `<span class="prompt-question-header">${escapeHtml(question.header)}</span>` : ''}
      <div class="prompt-title">${escapeHtml(question.question)}</div>
      <div class="prompt-options">
        ${(question.options ?? []).map((option, index) => promptOptionButtonHtml(0, option, index, false, disabled)).join('')}
      </div>
      <form id="prompt-other-form" class="prompt-other" autocomplete="off">
        <input id="prompt-other-input" class="prompt-other-input" type="text" data-qi="0" placeholder="Ou escreva outra resposta…" aria-label="Outra resposta" value="${escapeHtml(state.other || '')}" ${disabledAttr} />
        <button type="submit" class="prompt-other-button" ${disabledAttr}>Responder</button>
      </form>
      ${promptErrorHtml()}
    </div>`
  }

  return `<div class="prompt-card">
    <div class="prompt-head">
      <span class="prompt-badge">${badge}</span>
      <span class="prompt-step-label">${escapeHtml(stepLabel)}</span>
      ${busySpinner}
      ${closeButton}
    </div>
    <div class="prompt-multi-list">
      ${questions
        .map((question, qi) => {
          const state = promptSelectionState(qi)
          return `<div class="prompt-question-block">
            ${question.header ? `<span class="prompt-question-header">${escapeHtml(question.header)}</span>` : ''}
            <div class="prompt-question-text">${escapeHtml(question.question)}</div>
            <div class="prompt-options">
              ${(question.options ?? []).map((option, index) => promptOptionButtonHtml(qi, option, index, true, disabled)).join('')}
            </div>
            <input class="prompt-other-input prompt-other-inline" type="text" data-qi="${qi}" placeholder="Outra resposta (opcional)" aria-label="Outra resposta" value="${escapeHtml(state.other || '')}" ${disabledAttr} />
          </div>`
        })
        .join('')}
    </div>
    <button type="button" class="primary-button prompt-submit" data-action="prompt-submit-multi" ${disabledAttr}>Enviar resposta</button>
    ${promptErrorHtml()}
  </div>`
}

function updatePromptDock(session) {
  const dock = document.getElementById('prompt-dock')
  if (!dock) {
    return
  }
  const prompt = activePromptFor(session)
  const usable = Boolean(session && session.connected && session.writable && app.reachable)
  if (!prompt) {
    const signature = `${app.chat ?? ''}|none`
    if (app.promptDockSignature !== signature) {
      app.promptDockSignature = signature
      dock.hidden = true
      dock.innerHTML = ''
    }
    return
  }
  const key = `${app.chat}:${prompt.promptId}`
  if (app.promptDraftKey !== key) {
    app.promptDraftKey = key
    app.promptSelections = {}
    app.promptSelectionRevision += 1
    app.promptError = ''
    app.promptSubmitting = false
  }
  const signature = JSON.stringify([
    app.chat,
    prompt.promptId,
    app.promptSubmitting,
    app.promptError,
    usable,
    app.promptSelectionRevision
  ])
  if (app.promptDockSignature === signature && !dock.hidden) {
    return
  }
  app.promptDockSignature = signature
  dock.hidden = false
  dock.innerHTML = promptDockHtml(prompt, usable)
}

function syncPromptSelectionUi(prompt) {
  if (!prompt || prompt.kind !== 'question') {
    return
  }
  const dock = document.getElementById('prompt-dock')
  if (!dock) {
    return
  }
  for (const button of dock.querySelectorAll('[data-action="prompt-toggle"]')) {
    const qi = Number(button.dataset.qi)
    const index = Number(button.dataset.index)
    const state = promptSelectionState(qi)
    const selected = state.indices.includes(index)
    button.setAttribute('aria-pressed', selected ? 'true' : 'false')
    button.classList.toggle('is-selected', selected)
  }
}

async function submitPromptAnswer(payload) {
  const handle = app.chat
  const session = getActiveSession()
  const prompt = activePromptFor(session)
  if (!handle || !prompt || app.promptSubmitting) {
    return
  }
  if (!app.reachable) {
    app.promptError = 'Sem conexão com o Saker Pocket.'
    app.promptSelectionRevision += 1
    updateChatView()
    return
  }
  const promptId = prompt.promptId
  app.promptSubmitting = true
  app.promptError = ''
  app.promptSelectionRevision += 1
  updateChatView()
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(handle)}/prompt`, {
      method: 'POST',
      body: { promptId, ...payload },
      timeoutMs: 60000
    })
    app.answeredPromptByHandle.set(handle, promptId)
    app.promptSubmitting = false
    app.promptSelections = {}
    app.promptError = ''
    app.promptSelectionRevision += 1
    showToast(payload.action === 'cancel' ? 'Pergunta cancelada' : 'Resposta enviada')
    if (app.chat === handle) {
      updateChatView()
    }
    refreshSoon()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    if (error instanceof ApiError && error.code === 'prompt_answer_uncertain') {
      showToast(error.message)
    }
    app.promptSubmitting = false
    if (app.chat === handle) {
      app.promptError = error instanceof Error ? error.message : 'Não consegui responder.'
      app.promptSelectionRevision += 1
      updateChatView()
    }
  }
}

function submitOtherPromptForm() {
  const prompt = activePromptFor(getActiveSession())
  const input = document.getElementById('prompt-other-input')
  if (!prompt || !input) {
    return
  }
  const text = input.value.trim()
  if (!text) {
    app.promptError = 'Escreva uma resposta antes de enviar.'
    app.promptSelectionRevision += 1
    updateChatView()
    return
  }
  const state = promptSelectionState(0)
  state.other = text
  state.indices = []
  void submitPromptAnswer({ action: 'answer', selections: [{ indices: [], other: text }] })
}

function submitMultiPromptAnswer() {
  const prompt = activePromptFor(getActiveSession())
  if (!prompt || prompt.kind !== 'question') {
    return
  }
  const questions = prompt.questions ?? []
  for (const input of document.querySelectorAll('#prompt-dock .prompt-other-inline')) {
    const qi = Number(input.dataset.qi)
    if (Number.isInteger(qi) && questions[qi]) {
      promptSelectionState(qi).other = input.value
    }
  }
  const selections = questions.map((question, qi) => {
    const state = promptSelectionState(qi)
    const other = (state.other || '').trim()
    return {
      indices: question.multiSelect || !other ? [...state.indices] : [],
      other
    }
  })
  const anyAnswered = selections.some(
    (selection) => selection.indices.length > 0 || selection.other.length > 0
  )
  if (!anyAnswered) {
    app.promptError = 'Escolha uma opção ou escreva uma resposta.'
    app.promptSelectionRevision += 1
    updateChatView()
    return
  }
  void submitPromptAnswer({ action: 'answer', selections })
}

async function deleteTranscriptMessage(messageId) {
  const handle = app.chat
  const transcript = activeTranscript()
  if (
    !handle ||
    !transcript ||
    typeof messageId !== 'string' ||
    !messageId ||
    app.hidingMessageId
  ) {
    return
  }
  if (!transcript.messages.some((message) => message.id === messageId)) {
    return
  }
  const confirmed = window.confirm(
    'Apagar esta mensagem do Saker Pocket?\n\nEla some da conversa aqui no celular. O agente e o histórico no PC continuam com ela.'
  )
  if (!confirmed) {
    return
  }
  app.hidingMessageId = messageId
  app.lastChatHtml = null
  updateChatView()
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(handle)}/transcript/hide`, {
      method: 'POST',
      body: { messageId },
      timeoutMs: 15000
    })
    if (app.chat === handle && app.transcript === transcript) {
      transcript.messages = transcript.messages.filter((message) => message.id !== messageId)
      transcript.hiddenCount =
        (Number.isInteger(transcript.hiddenCount) ? transcript.hiddenCount : 0) + 1
      app.lastChatHtml = null
      showToast('Mensagem apagada do Saker Pocket')
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    showToast(error instanceof Error ? error.message : 'Não consegui apagar a mensagem.')
  } finally {
    app.hidingMessageId = ''
    if (app.chat === handle) {
      app.lastChatHtml = null
      updateChatView()
    }
  }
}

async function loadOlderTranscript() {
  const handle = app.chat
  const transcript = app.transcript
  if (
    !handle ||
    !transcript ||
    transcript.loadingOlder ||
    transcript.hasMore !== true ||
    !Number.isInteger(transcript.beforeOffset) ||
    transcript.messages.length >= 300
  ) {
    return
  }
  const targetTranscript = transcript
  targetTranscript.loadingOlder = true
  targetTranscript.olderError = ''
  updateChatView()
  try {
    const response = await apiRequest(
      `/api/chats/${encodeURIComponent(handle)}/transcript?limit=40&beforeOffset=${targetTranscript.beforeOffset}`,
      { timeoutMs: 30000 }
    )
    if (app.chat !== handle || app.transcript !== targetTranscript) {
      return
    }
    const page = response.transcript
    if (!page || !page.available) {
      throw new Error('Não consegui carregar as mensagens anteriores agora.')
    }
    const existingIds = new Set(targetTranscript.messages.map((message) => message.id))
    const older = (Array.isArray(page.messages) ? page.messages : []).filter(
      (message) => !existingIds.has(message.id)
    )
    if (older.length > 0) {
      const scroller = document.getElementById('chat-body')
      if (scroller) {
        app.scrollAnchorFromBottom = scroller.scrollHeight - scroller.scrollTop
      }
      targetTranscript.messages = [...older, ...targetTranscript.messages]
    }
    targetTranscript.hasMore = page.hasMore === true
    targetTranscript.beforeOffset = Number.isInteger(page.beforeOffset) ? page.beforeOffset : null
    targetTranscript.loadedOlder = true
    targetTranscript.loadingOlder = false
    targetTranscript.updatedAt = page.updatedAt ?? Date.now()
    app.forceScrollChat = false
    updateChatView()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    targetTranscript.loadingOlder = false
    targetTranscript.olderError =
      error instanceof Error ? error.message : 'Não consegui carregar as mensagens anteriores.'
    if (app.chat === handle && app.transcript === targetTranscript) {
      updateChatView()
    }
  }
}

function setTextIfChanged(id, text) {
  const element = document.getElementById(id)
  if (element && element.textContent !== text) {
    element.textContent = text
  }
}

function updateChatView() {
  if (app.view !== 'route' || app.route.name !== 'chat') {
    return
  }
  const session = getActiveSession()
  const project = getActiveProject(session)

  const projectLabel = project?.name || session?.projectName || 'Saker'
  setTextIfChanged(
    'chat-project',
    project?.branch ? `${projectLabel} · ${project.branch}` : projectLabel
  )
  const title = session?.title || 'Chat'
  setTextIfChanged('chat-title', title)
  document.title = `${title} · Saker Pocket`

  const statusEl = document.getElementById('chat-status')
  if (statusEl) {
    let tone = 'idle'
    let label = 'Indisponível'
    if (session) {
      if (!app.reachable || (app.serverState && !app.serverState.connected)) {
        tone = 'offline'
        label = 'Sem conexão'
      } else {
        tone = statusTone(session.status, session.statusRaw)
        label = statusLabel(session.status, session.statusRaw)
      }
    }
    const statusHtml = `<span class="status-dot" data-tone="${tone}"></span><span class="status-text" data-tone="${tone}">${escapeHtml(label)}</span>`
    if (statusEl.dataset.html !== statusHtml) {
      statusEl.dataset.html = statusHtml
      statusEl.innerHTML = statusHtml
    }
  }

  const tabConversa = document.getElementById('tab-conversa')
  const tabTerminal = document.getElementById('tab-terminal')
  if (tabConversa) {
    tabConversa.setAttribute('aria-selected', app.chatTab === 'conversa' ? 'true' : 'false')
  }
  if (tabTerminal) {
    tabTerminal.setAttribute('aria-selected', app.chatTab === 'terminal' ? 'true' : 'false')
  }

  const toolbar = document.getElementById('terminal-toolbar')
  const isTerminal = app.chatTab === 'terminal'
  if (toolbar) {
    toolbar.hidden = !isTerminal
  }
  if (isTerminal) {
    const toolbarLabel = document.getElementById('terminal-toolbar-label')
    const screenStatus = app.screen?.status === 'exited' ? 'sessão encerrada' : 'tela ao vivo'
    const label = app.screenError
      ? `Tela indisponível · ${String(app.screenError)}`
      : `Tela ao vivo · ${screenStatus === 'tela ao vivo' ? 'atualiza automaticamente' : screenStatus}`
    if (toolbarLabel && toolbarLabel.textContent !== label) {
      toolbarLabel.textContent = label
    }
    const dec = toolbar.querySelector('[data-action="font-dec"]')
    const inc = toolbar.querySelector('[data-action="font-inc"]')
    if (dec) {
      dec.disabled = app.termFontSize <= 10
    }
    if (inc) {
      inc.disabled = app.termFontSize >= 18
    }
  }

  updateChatBody(session)
  updatePromptDock(session)
  updateComposerControls(session)
}

function updateChatBody(session) {
  const scroller = document.getElementById('chat-body')
  if (!scroller) {
    return
  }
  if (app.chatTab === 'conversa') {
    const force = app.forceScrollChat
    if (force) {
      app.followBottom = true
    }
    const anchorFromBottom = app.scrollAnchorFromBottom
    app.scrollAnchorFromBottom = null
    const html = conversationHtml(session)
    const changed = html !== app.lastChatHtml
    if (changed || force) {
      if (scroller.className !== 'chat-body chat-scroll') {
        scroller.className = 'chat-body chat-scroll'
      }
      if (changed) {
        app.suppressScroll = true
        const previousTop = scroller.scrollTop
        const previousFromBottom =
          anchorFromBottom !== null ? scroller.scrollHeight - scroller.scrollTop : undefined
        scroller.innerHTML = html
        app.lastChatHtml = html
        applyChatScroll({
          previousTop,
          fromBottom: anchorFromBottom !== null ? Math.max(0, previousFromBottom ?? 0) : undefined,
          follow: app.followBottom
        })
      } else if (force) {
        scrollChatToBottom(true)
      }
    }
    if (force) {
      app.forceScrollChat = false
    }
    updateJumpButton()
    return
  }

  // Terminal tab
  const force = app.forceScrollChat
  if (force) {
    app.followBottom = true
    app.lastTerminalText = null
  }
  if (scroller.className !== 'chat-body terminal-scroll') {
    scroller.className = 'chat-body terminal-scroll'
  }
  scroller.style.setProperty('--term-size', String(app.termFontSize))
  let pre = document.getElementById('terminal-lines')
  if (!pre) {
    app.suppressScroll = true
    const previousTop = scroller.scrollTop
    scroller.innerHTML =
      '<pre class="terminal-lines" id="terminal-lines"></pre><p class="terminal-empty" id="terminal-empty" hidden></p>'
    pre = document.getElementById('terminal-lines')
    app.lastTerminalText = null
    applyChatScroll({ previousTop, follow: app.followBottom })
  }
  const emptyEl = document.getElementById('terminal-empty')
  const text =
    app.screen && app.screen.handle === app.chat ? (app.screen.lines ?? []).join('\n') : ''
  const emptyMessage = app.screenError
    ? app.screenError
    : !app.reachable
      ? 'Sem conexão com o Saker Pocket. Tentando reconectar…'
      : 'Lendo a tela do terminal…'
  if (emptyEl) {
    if (emptyEl.textContent !== emptyMessage) {
      emptyEl.textContent = emptyMessage
    }
    const shouldHideEmpty = text.length > 0
    if (emptyEl.hidden !== shouldHideEmpty) {
      emptyEl.hidden = shouldHideEmpty
    }
  }
  if (pre && text !== app.lastTerminalText) {
    if (!force) {
      app.suppressScroll = true
    }
    const previousTop = scroller.scrollTop
    pre.textContent = text
    app.lastTerminalText = text
    applyChatScroll({ previousTop, follow: app.followBottom })
  }
  if (force) {
    app.forceScrollChat = false
    scrollChatToBottom(true)
  } else {
    updateJumpButton()
  }
}

function setChatTab(tab) {
  if (tab !== 'conversa' && tab !== 'terminal') {
    return
  }
  if (app.chatTab === tab) {
    return
  }
  app.chatTab = tab
  app.followBottom = true
  app.forceScrollChat = true
  app.lastChatHtml = null
  app.lastTerminalText = null
  updateChatView()
  refreshSoon()
}

function adjustFont(delta) {
  const next = clampFontSize(app.termFontSize + delta)
  if (next === app.termFontSize) {
    return
  }
  app.termFontSize = next
  try {
    localStorage.setItem('saker-pocket.termFontSize', String(next))
  } catch {
    // ignore
  }
  const scroller = document.getElementById('chat-body')
  const previousTop = scroller?.scrollTop ?? 0
  if (scroller && app.chatTab === 'terminal') {
    app.suppressScroll = true
    scroller.style.setProperty('--term-size', String(next))
    applyChatScroll({ previousTop, follow: app.followBottom })
  }
  updateChatView()
}

const SUPPORTED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp'
])

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Não consegui ler a imagem.'))
    reader.readAsDataURL(file)
  })
}

function loadImageElement(dataUrl) {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = dataUrl
  })
}

function stripDataUrl(dataUrl) {
  return String(dataUrl ?? '').replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
}

function base64ByteLength(base64) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

async function prepareImageFile(file) {
  const originalName = file.name || 'imagem'
  const dataUrl = await readFileAsDataUrl(file)
  const originalBase64 = stripDataUrl(dataUrl)
  const type = (file.type || '').toLowerCase()
  const nameLooksImage = /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(originalName)
  if (!type.startsWith('image/') && !nameLooksImage) {
    throw new Error('Escolha um arquivo de imagem, como JPG ou PNG.')
  }
  const supportedMime =
    SUPPORTED_IMAGE_TYPES.has(type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(originalName)
  const image = await loadImageElement(dataUrl)
  if (!image) {
    if (supportedMime && base64ByteLength(originalBase64) <= 18 * 1024 * 1024) {
      return { base64: originalBase64, fileName: originalName }
    }
    throw new Error('Não consegui ler essa imagem. Use JPG ou PNG.')
  }
  const maxEdge = 2000
  const maxBytes = 3_600_000
  const width = image.naturalWidth || image.width || 1
  const height = image.naturalHeight || image.height || 1
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  const needsResize = scale < 1
  const needsCompress = base64ByteLength(originalBase64) > maxBytes
  if (supportedMime && !needsResize && !needsCompress && type !== 'image/bmp') {
    return { base64: originalBase64, fileName: originalName }
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Não consegui preparar a imagem.')
  }
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  let quality = 0.86
  let encoded = stripDataUrl(canvas.toDataURL('image/jpeg', quality))
  while (base64ByteLength(encoded) > maxBytes && quality > 0.5) {
    quality -= 0.1
    encoded = stripDataUrl(canvas.toDataURL('image/jpeg', quality))
  }
  if (base64ByteLength(encoded) > 18 * 1024 * 1024) {
    throw new Error('A imagem é grande demais.')
  }
  const stem = originalName.replace(/\.[^.]+$/, '') || 'imagem'
  return { base64: encoded, fileName: `${stem}.jpg` }
}

async function attachImages(files) {
  if (app.attachmentBusy) {
    return
  }
  const handle = app.chat
  const session = getActiveSession()
  if (!handle || !session) {
    return
  }
  if (!session.connected || !session.writable || !app.reachable) {
    app.composerError = 'Este chat não aceita anexos agora.'
    renderComposerError()
    return
  }
  if (activePromptFor(session)) {
    app.composerError = 'Responda acima antes de anexar uma imagem.'
    renderComposerError()
    return
  }
  const selected = files.slice(0, 4)
  if (selected.length === 0) {
    return
  }
  app.attachmentBusy = true
  app.attachmentBusyLabel = 'Preparando imagem…'
  app.composerError = ''
  updateComposerControls(session)
  let attachedCount = 0
  try {
    for (let index = 0; index < selected.length; index += 1) {
      const file = selected[index]
      const previewUrl = URL.createObjectURL(file)
      try {
        app.attachmentBusyLabel =
          selected.length > 1
            ? `Preparando imagem ${index + 1} de ${selected.length}…`
            : 'Preparando imagem…'
        updateAttachmentUi()
        const prepared = await prepareImageFile(file)
        if (app.chat !== handle) {
          URL.revokeObjectURL(previewUrl)
          return
        }
        app.attachmentBusyLabel =
          selected.length > 1
            ? `Enviando imagem ${index + 1} de ${selected.length}…`
            : 'Enviando imagem…'
        updateAttachmentUi()
        const response = await apiRequest(`/api/chats/${encodeURIComponent(handle)}/image`, {
          method: 'POST',
          body: { base64: prepared.base64, fileName: prepared.fileName },
          timeoutMs: 120000
        })
        if (app.chat !== handle) {
          URL.revokeObjectURL(previewUrl)
          return
        }
        app.attachedImages.push({
          id:
            response.image?.attachmentId ||
            `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
          name: response.image?.fileName || prepared.fileName || file.name || 'imagem',
          previewUrl
        })
        attachedCount += 1
        app.lastAttachmentHtml = null
        updateAttachmentUi()
      } catch (error) {
        URL.revokeObjectURL(previewUrl)
        if (error instanceof ApiError && error.status === 401) {
          handleUnauthorized()
          return
        }
        throw error
      }
    }
  } catch (error) {
    if (app.chat === handle) {
      app.composerError = error instanceof Error ? error.message : 'Não consegui anexar a imagem.'
    }
  } finally {
    app.attachmentBusy = false
    app.attachmentBusyLabel = ''
    if (app.chat === handle) {
      updateComposerControls()
      if (attachedCount > 0 && !app.composerError) {
        showToast(
          attachedCount === 1
            ? 'Imagem anexada ao chat'
            : `${attachedCount} imagens anexadas ao chat`
        )
      }
      refreshSoon()
    }
  }
}

async function removeAttachment(attachmentId) {
  const handle = app.chat
  const image = app.attachedImages.find((entry) => entry.id === attachmentId)
  if (!handle || !image || app.attachmentBusy || app.sending) {
    return
  }
  const session = getActiveSession()
  if (!session) {
    return
  }
  if (activePromptFor(session)) {
    app.composerError = 'Responda acima antes de remover a imagem.'
    renderComposerError()
    return
  }
  const remainingIds = app.attachedImages
    .filter((entry) => entry.id !== attachmentId)
    .map((entry) => entry.id)
  app.attachmentBusy = true
  app.attachmentBusyLabel = 'Removendo imagem…'
  app.composerError = ''
  updateComposerControls(session)
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(handle)}/attachments`, {
      method: 'POST',
      body: { attachmentIds: remainingIds },
      timeoutMs: 30000
    })
    if (app.chat !== handle) {
      return
    }
    app.attachedImages = app.attachedImages.filter((entry) => entry.id !== attachmentId)
    try {
      if (image.previewUrl) {
        URL.revokeObjectURL(image.previewUrl)
      }
    } catch {
      // ignore revoke failures
    }
    app.lastAttachmentHtml = null
    showToast('Imagem removida do anexo')
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    if (app.chat === handle) {
      app.composerError = error instanceof Error ? error.message : 'Não consegui remover a imagem.'
    }
  } finally {
    app.attachmentBusy = false
    app.attachmentBusyLabel = ''
    if (app.chat === handle) {
      updateComposerControls()
      refreshSoon()
    }
  }
}

function imageFilesFromClipboardItems(items) {
  const files = []
  for (const item of Array.from(items ?? [])) {
    if (!item || item.kind !== 'file' || !item.type || !item.type.startsWith('image/')) {
      continue
    }
    const file = item.getAsFile?.()
    if (file) {
      files.push(file)
    }
  }
  return files
}

async function pasteImageFromClipboard() {
  const session = getActiveSession()
  if (!app.chat || !session || app.attachmentBusy) {
    return
  }
  if (activePromptFor(session)) {
    app.composerError = 'Responda acima antes de colar uma imagem.'
    renderComposerError()
    return
  }
  if (!session.connected || !session.writable || !app.reachable) {
    app.composerError = 'Este chat não aceita anexos agora.'
    renderComposerError()
    return
  }
  if (!navigator.clipboard?.read) {
    app.composerError =
      'Este navegador não deixa colar imagem pelo botão. Use o botão de imagem ou segure no campo e escolha Colar.'
    renderComposerError()
    return
  }
  app.attachmentBusy = true
  app.attachmentBusyLabel = 'Lendo a área de transferência…'
  app.composerError = ''
  updateComposerControls(session)
  try {
    const clipboardItems = await navigator.clipboard.read()
    const files = []
    for (const item of clipboardItems) {
      const imageType = item.types.find((type) => type.startsWith('image/'))
      if (!imageType) {
        continue
      }
      const blob = await item.getType(imageType)
      const extension = imageType.split('/')[1]?.split('+')[0] || 'png'
      files.push(
        new File([blob], `colada-${Date.now()}-${files.length + 1}.${extension}`, {
          type: imageType
        })
      )
      if (files.length >= 4) {
        break
      }
    }
    app.attachmentBusy = false
    app.attachmentBusyLabel = ''
    if (files.length === 0) {
      app.composerError =
        'Não encontrei nenhuma foto na área de transferência. Copie uma imagem primeiro.'
      updateComposerControls(session)
      return
    }
    updateComposerControls(session)
    await attachImages(files)
  } catch (error) {
    app.attachmentBusy = false
    app.attachmentBusyLabel = ''
    const name = error && typeof error === 'object' ? error.name : ''
    app.composerError =
      name === 'NotAllowedError'
        ? 'Permita o acesso à área de transferência para colar a imagem.'
        : 'Não consegui ler a área de transferência. Copie a foto de novo ou use o botão de imagem.'
    updateComposerControls(session)
  }
}

async function sendCurrentMessage() {
  const handle = app.chat
  const input = document.getElementById('composer-input')
  if (!handle || !input || app.sending) {
    return
  }
  const text = input.value
  const hasText = text.trim().length > 0
  const hasImages = app.attachedImages.length > 0
  if (!hasText && !hasImages) {
    return
  }
  const session = getActiveSession()
  if (!session) {
    app.composerError = 'Esse chat não está mais aberto no Saker.'
    renderComposerError()
    return
  }
  if (activePromptFor(session)) {
    return
  }
  cancelDictation({ abort: true })
  app.sending = true
  app.composerError = ''
  updateComposerControls(session)
  try {
    await (hasText
      ? apiRequest(`/api/chats/${encodeURIComponent(handle)}/message`, {
          method: 'POST',
          body: { text },
          timeoutMs: 22000
        })
      : apiRequest(`/api/chats/${encodeURIComponent(handle)}/submit`, {
          method: 'POST',
          body: {},
          timeoutMs: 22000
        }))
    if (app.chat === handle) {
      app.drafts.delete(handle)
      const currentInput = document.getElementById('composer-input')
      if (currentInput) {
        currentInput.value = ''
        autoGrowComposer(currentInput)
      }
      clearAttachments()
      app.forceScrollChat = true
      app.followBottom = true
      updateAttachmentUi()
    }
    showToast(hasImages && !hasText ? 'Imagem enviada' : 'Mensagem enviada')
    refreshSoon()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    if (app.chat === handle) {
      app.composerError = error instanceof Error ? error.message : 'Não consegui enviar a mensagem.'
    }
  } finally {
    app.sending = false
    if (app.chat === handle) {
      updateComposerControls()
    }
  }
}

async function interruptCurrent() {
  const handle = app.chat
  if (!handle || app.interrupting) {
    return
  }
  const session = getActiveSession()
  if (!session) {
    return
  }
  if (!window.confirm('Interromper o turno atual deste chat?')) {
    return
  }
  app.interrupting = true
  app.composerError = ''
  updateComposerControls(session)
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(handle)}/interrupt`, {
      method: 'POST',
      body: {}
    })
    showToast('Interrupção enviada')
    refreshSoon()
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized()
      return
    }
    if (app.chat === handle) {
      app.composerError = error instanceof Error ? error.message : 'Não consegui interromper.'
    }
  } finally {
    app.interrupting = false
    if (app.chat === handle) {
      updateComposerControls()
    }
  }
}

/* ---------------- Global listeners ---------------- */

document.addEventListener('click', (event) => {
  if (event.target instanceof Element) {
    const summary = event.target.closest('#chat-body details[data-detail-id] > summary')
    if (summary) {
      const details = summary.parentElement
      if (details instanceof HTMLDetailsElement && details.dataset.detailId) {
        const detailId = details.dataset.detailId
        setTimeout(() => {
          if (details.isConnected) {
            app.transcriptDetailState.set(detailId, details.open)
          }
        }, 0)
      }
    }
  }
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null
  if (!target) {
    return
  }
  const action = target.dataset.action
  switch (action) {
    case 'open-chat': {
      const handle = target.dataset.handle
      if (handle) {
        openChat(handle)
      }
      break
    }
    case 'back':
      goBack()
      break
    case 'tab':
      setChatTab(target.dataset.tab === 'terminal' ? 'terminal' : 'conversa')
      break
    case 'open-terminal':
      setChatTab('terminal')
      break
    case 'toggle-history':
      app.showHistory = !app.showHistory
      app.lastChatHtml = null
      updateChatView()
      break
    case 'font-dec':
      adjustFont(-1)
      break
    case 'font-inc':
      adjustFont(1)
      break
    case 'jump-bottom':
      scrollChatToBottom(true)
      break
    case 'stop':
      void interruptCurrent()
      break
    case 'retry':
      app.lastChatHtml = null
      refreshSoon()
      break
    case 'load-older-transcript':
      void loadOlderTranscript()
      break
    case 'delete-message':
      void deleteTranscriptMessage(target.dataset.messageId || '')
      break
    case 'remove-attachment':
      void removeAttachment(target.dataset.attachmentId || '')
      break
    case 'attach-image': {
      const fileInput = document.getElementById('image-input')
      if (fileInput && !app.attachmentBusy) {
        fileInput.click()
      }
      break
    }
    case 'paste-image':
      void pasteImageFromClipboard()
      break
    case 'toggle-dictation':
      toggleDictation()
      break
    case 'prompt-option': {
      const optionId = target.dataset.optionId || ''
      if (optionId) {
        void submitPromptAnswer({ action: 'approval', optionId })
      }
      break
    }
    case 'prompt-pick': {
      const prompt = activePromptFor(getActiveSession())
      if (!prompt || prompt.kind !== 'question' || app.promptSubmitting) {
        break
      }
      const index = Number(target.dataset.index)
      const question = prompt.questions?.[0]
      if (
        !Number.isInteger(index) ||
        !question ||
        index < 0 ||
        index >= (question.options?.length ?? 0)
      ) {
        break
      }
      const selections = (prompt.questions ?? []).map((_, qi) =>
        qi === 0 ? { indices: [index], other: '' } : { indices: [], other: '' }
      )
      void submitPromptAnswer({ action: 'answer', selections })
      break
    }
    case 'prompt-toggle': {
      const prompt = activePromptFor(getActiveSession())
      if (!prompt || prompt.kind !== 'question' || app.promptSubmitting) {
        break
      }
      const qi = Number(target.dataset.qi)
      const index = Number(target.dataset.index)
      const question = prompt.questions?.[qi]
      if (
        !question ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= (question.options?.length ?? 0)
      ) {
        break
      }
      const state = promptSelectionState(qi)
      if (question.multiSelect) {
        state.indices = state.indices.includes(index)
          ? state.indices.filter((value) => value !== index)
          : [...state.indices, index].sort((a, b) => a - b)
      } else {
        state.indices = [index]
        state.other = ''
      }
      app.promptSelectionRevision += 1
      updateChatView()
      break
    }
    case 'prompt-submit-multi':
      submitMultiPromptAnswer()
      break
    case 'prompt-cancel':
      void submitPromptAnswer({ action: 'cancel' })
      break
    default:
      break
  }
})

document.addEventListener('submit', (event) => {
  if (event.target?.id === 'pairing-form') {
    event.preventDefault()
    void submitPairingForm()
  } else if (event.target?.id === 'composer-form') {
    event.preventDefault()
    void sendCurrentMessage()
  } else if (event.target?.id === 'prompt-other-form') {
    event.preventDefault()
    submitOtherPromptForm()
  }
})

document.addEventListener('change', (event) => {
  if (event.target?.id !== 'image-input') {
    return
  }
  const files = Array.from(event.target.files ?? [])
  event.target.value = ''
  if (files.length > 0) {
    void attachImages(files)
  }
})

document.addEventListener('paste', (event) => {
  if (!app.chat || app.view !== 'route' || app.route.name !== 'chat') {
    return
  }
  const clipboardData = event.clipboardData
  let files = imageFilesFromClipboardItems(clipboardData?.items)
  if (files.length === 0 && clipboardData?.files) {
    files = Array.from(clipboardData.files).filter((file) =>
      String(file.type || '').startsWith('image/')
    )
  }
  if (files.length === 0) {
    return
  }
  event.preventDefault()
  const session = getActiveSession()
  if (!session) {
    return
  }
  if (activePromptFor(session)) {
    app.composerError = 'Responda acima antes de colar uma imagem.'
    renderComposerError()
    return
  }
  if (app.attachmentBusy) {
    return
  }
  void attachImages(files)
})

document.addEventListener('input', (event) => {
  if (event.target?.classList?.contains('prompt-other-input')) {
    const input = event.target
    const qi = Number(input.dataset.qi ?? '0')
    const prompt = activePromptFor(getActiveSession())
    if (prompt && prompt.kind === 'question' && prompt.questions?.[qi]) {
      const state = promptSelectionState(qi)
      state.other = input.value
      if (!prompt.questions[qi].multiSelect && input.value.trim().length > 0) {
        state.indices = []
        syncPromptSelectionUi(prompt)
      }
    }
    return
  }
  if (event.target?.id !== 'composer-input') {
    return
  }
  const input = event.target
  if (app.chat) {
    app.drafts.set(app.chat, input.value)
  }
  autoGrowComposer(input)
  if (app.composerError) {
    app.composerError = ''
    renderComposerError()
  }
  updateComposerControls()
})

document.addEventListener('keydown', (event) => {
  if (event.target?.id !== 'composer-input') {
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault()
    void sendCurrentMessage()
  }
})

document.addEventListener(
  'scroll',
  (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || target.id !== 'chat-body') {
      return
    }
    if (app.suppressScroll) {
      return
    }
    const distance = target.scrollHeight - target.scrollTop - target.clientHeight
    const nextFollow = distance < 48
    if (nextFollow !== app.followBottom) {
      app.followBottom = nextFollow
      updateJumpButton()
    }
  },
  true
)

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(app.pollTimer)
    app.pollTimer = null
    return
  }
  if (app.view === 'route') {
    refreshSoon()
  }
})

window.addEventListener('hashchange', handleRouteChange)
window.addEventListener('online', () => {
  if (app.view === 'route') {
    refreshSoon()
  }
})

async function boot() {
  registerServiceWorker()
  clearTimeout(app.bootRetryTimer)
  app.bootRetryTimer = null
  const invite = consumePairingInviteFromLocation()
  if (invite) {
    renderPairing('Preparando o pareamento seguro…')
    await startPairingFlow(invite)
    return
  }
  let stored = null
  try {
    stored = await loadDeviceCredentials()
  } catch {
    stored = null
  }
  if (!stored) {
    renderPairing()
    return
  }
  try {
    const session = await getCurrentSession()
    applyAuth(session)
    await openAuthenticatedApp()
  } catch (error) {
    if (error instanceof ApiError && error.status === 0) {
      renderPairing('Sem conexão com o Saker Pocket. Tentando reconectar…')
      scheduleBootRetry()
      return
    }
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      await recoverFromUnauthorized({ reason: 'Sua sessão expirou. Reconectando…' })
      return
    }
    await recoverFromUnauthorized({
      reason: 'Não consegui validar este dispositivo. Pareie novamente se necessário.'
    })
  }
}

void boot()
