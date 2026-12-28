import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { PocketError } from './pocket-error.mjs'
import {
  cookieHeader,
  hashToken,
  isLocalPanelRequest,
  normalizePublicOrigin,
  parseCookies,
  sameOriginRequest
} from './http-security.mjs'

const require = createRequire(import.meta.url)
let qrcode = null
try {
  qrcode = require('qrcode')
} catch {
  qrcode = null
}

const PANEL_COOKIE = 'saker_panel_session'
const PANEL_SESSION_TTL_MS = 8 * 60 * 60 * 1000
const MAX_PANEL_SESSIONS = 16

export function createPanelSurface({
  security,
  stateService,
  options,
  getTunnel,
  syncTunnelOrigin,
  getPort,
  sendJson,
  startedAt
}) {
  const qrCache = new Map()
  const panelSessions = new Map()

  const makeQr = async (text) => {
    if (!qrcode) {
      return null
    }
    const cached = qrCache.get(text)
    if (cached) {
      return cached
    }
    const promise = qrcode
      .toDataURL(text, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 560,
        color: { dark: '#0a0a0aff', light: '#ffffffff' }
      })
      .catch(() => null)
    qrCache.set(text, promise)
    if (qrCache.size > 8) {
      const oldest = qrCache.keys().next().value
      if (oldest !== undefined) {
        qrCache.delete(oldest)
      }
    }
    return promise
  }

  const buildPanelInfo = async () => {
    await syncTunnelOrigin()
    const tunnel = getTunnel?.() ?? null
    const tunnelStatus = tunnel
      ? tunnel.status
      : { enabled: false, state: 'disabled', url: null, error: null, attempt: 0, protected: false }
    const publicUrl = tunnelStatus.state === 'running' ? (tunnelStatus.url ?? null) : null
    const publicOrigin = normalizePublicOrigin(publicUrl)
    const protectedTunnel = tunnelStatus.protected === true && Boolean(publicOrigin)
    const localHost =
      options.host === '0.0.0.0' || options.host === '::' || options.host === '::1'
        ? '127.0.0.1'
        : options.host === 'localhost'
          ? 'localhost'
          : options.host
    const localBase = `http://${localHost}:${getPort()}`
    const invitation = publicOrigin && protectedTunnel ? await security.ensureInvitation() : null
    const publicLink =
      invitation && publicOrigin ? `${publicOrigin}/#pair=${invitation.token}` : null
    const primaryUrl = publicLink
    const qrDataUrl = primaryUrl ? await makeQr(primaryUrl) : null
    const state = await stateService.getState({ maxAgeMs: 1200 })
    const summary = security.getPublicSummary()
    return {
      ok: true,
      startedAt,
      links: { public: publicLink, local: null, lan: [] },
      primaryUrl,
      qrDataUrl,
      pairing: invitation
        ? { active: true, expiresAt: invitation.expiresAt }
        : { active: false, expiresAt: null },
      security: summary,
      tunnel: {
        enabled: tunnelStatus.enabled === true,
        state: tunnelStatus.state,
        error: tunnelStatus.error ?? null,
        attempt: tunnelStatus.attempt ?? 0,
        url: publicUrl,
        protected: protectedTunnel && Boolean(publicUrl)
      },
      lanAvailable: false,
      lanAddresses: [],
      saker: {
        connected: state.connected === true,
        error: state.error ?? null,
        sessionCount: state.sessionCount ?? 0,
        projectCount: state.projectCount ?? 0
      },
      localPanelUrl: `${localBase}/painel`
    }
  }

  const enforceSameOrigin = (req) => {
    if (!sameOriginRequest(req, { requireCustomHeader: true })) {
      throw new PocketError(403, 'invalid_origin', 'Origem da requisi??o n?o permitida.')
    }
  }

  const requirePanelSession = (req) => {
    if (!isLocalPanelRequest(req)) {
      throw new PocketError(403, 'local_only', 'Este painel só pode ser aberto neste PC.')
    }
    const token = parseCookies(req.headers.cookie).get(PANEL_COOKIE)
    if (!token) {
      throw new PocketError(401, 'panel_session_required', 'Abra o painel local novamente.')
    }
    const key = hashToken(token)
    const session = panelSessions.get(key)
    if (!session || session.expiresAt <= Date.now()) {
      panelSessions.delete(key)
      throw new PocketError(401, 'panel_session_required', 'Sessão do painel expirada.')
    }
    return { key, session }
  }

  const createPanelSession = () => {
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    panelSessions.set(hashToken(token), { createdAt: now, expiresAt: now + PANEL_SESSION_TTL_MS })
    if (panelSessions.size > MAX_PANEL_SESSIONS) {
      const oldest = panelSessions.keys().next().value
      if (oldest !== undefined) {
        panelSessions.delete(oldest)
      }
    }
    return token
  }

  const handlePanelRequest = async ({ req, res, method, pathname, segments, body }) => {
    if (!isLocalPanelRequest(req)) {
      throw new PocketError(403, 'local_only', 'Este painel só pode ser aberto neste PC.')
    }
    if (method === 'POST') {
      enforceSameOrigin(req, { requireCustomHeader: true })
    } else if (!sameOriginRequest(req, { requireCustomHeader: false })) {
      throw new PocketError(403, 'invalid_origin', 'Origem da requisição não permitida.')
    }
    if (segments[1] === 'painel' && segments[2] === 'session' && method === 'POST') {
      const token = createPanelSession()
      res.setHeader(
        'Set-Cookie',
        cookieHeader(req, PANEL_COOKIE, token, PANEL_SESSION_TTL_MS / 1000)
      )
      sendJson(res, 200, { ok: true })
      return
    }
    requirePanelSession(req)
    if (
      method === 'GET' &&
      (pathname === '/api/painel-info' ||
        (segments[1] === 'painel' && segments[2] === 'info' && segments.length === 3))
    ) {
      sendJson(res, 200, await buildPanelInfo())
      return
    }
    if (segments[1] === 'painel' && segments[2] === 'pairing' && segments[3] && method === 'POST') {
      const payload = await body()
      if (segments[3] === 'approve') {
        const snapshot = await security.approvePairing(payload.requestId)
        sendJson(res, 200, { ok: true, snapshot })
        return
      }
      if (segments[3] === 'reject') {
        const snapshot = await security.rejectPairing(payload.requestId)
        sendJson(res, 200, { ok: true, snapshot })
        return
      }
    }
    if (segments[1] === 'painel' && segments[2] === 'settings' && method === 'POST') {
      const payload = await body()
      const previousEmail = security.getPublicSummary().authorizedEmail
      const snapshot = await security.updateSettings(payload)
      if (snapshot.authorizedEmail !== previousEmail) {
        const tunnel = getTunnel?.() ?? null
        if (tunnel && tunnel.status.enabled) {
          await tunnel.stop()
          void tunnel.start().catch(() => undefined)
        }
      }
      sendJson(res, 200, { ok: true, snapshot })
      return
    }
    if (segments[1] === 'painel' && segments[2] === 'rotate-link' && method === 'POST') {
      const snapshot = await security.rotatePairingInvitation()
      sendJson(res, 200, { ok: true, snapshot })
      return
    }
    if (segments[1] === 'painel' && segments[2] === 'emergency-lock' && method === 'POST') {
      const snapshot = await security.emergencyLock()
      const tunnel = getTunnel?.() ?? null
      await tunnel?.stop().catch(() => undefined)
      sendJson(res, 200, { ok: true, snapshot })
      return
    }
    throw new PocketError(404, 'not_found', 'Rota não encontrada.')
  }

  return { buildPanelInfo, handlePanelRequest }
}

export async function generateTerminalQr(text) {
  if (!qrcode) {
    return ''
  }
  try {
    return await qrcode.toString(text, {
      type: 'utf8',
      small: true,
      errorCorrectionLevel: 'M',
      margin: 2
    })
  } catch {
    return ''
  }
}
