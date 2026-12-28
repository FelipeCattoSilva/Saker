import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { createPanelSurface } from './panel-routes.mjs'
export { generateTerminalQr } from './panel-routes.mjs'
import { handleStaticRequest, setSecurityHeaders } from './static-files.mjs'
import { PocketError } from './pocket-error.mjs'
import {
  clearCookieHeader,
  clientRateLimitKey,
  cookieHeader,
  createRateLimiter,
  normalizePublicOrigin,
  parseCookies,
  requestOrigin,
  sameOriginRequest
} from './http-security.mjs'

const SESSION_COOKIE = 'saker_session'
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const HANDLE_PATTERN = /^[A-Za-z0-9_-]{1,160}$/
const ROUTE_PERMISSIONS = new Map([
  ['screen', 'chats:read'],
  ['transcript', 'chats:read'],
  ['hide', 'chats:actions'],
  ['attachments', 'chats:send'],
  ['message', 'chats:send'],
  ['interrupt', 'chats:actions'],
  ['submit', 'chats:send'],
  ['prompt', 'chats:actions'],
  ['image', 'chats:send']
])

function sendJson(res, status, body) {
  if (res.writableEnded) {
    return
  }
  const json = Buffer.from(JSON.stringify(body))
  let payload = json
  const acceptsGzip = String(res.req?.headers['accept-encoding'] ?? '').includes('gzip')
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  if (acceptsGzip && json.length > 1024) {
    payload = gzipSync(json, { level: 6 })
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Vary', 'Accept-Encoding')
  }
  res.setHeader('Content-Length', payload.length)
  setSecurityHeaders(res)
  res.end(payload)
}

function sendError(res, error) {
  if (error instanceof PocketError) {
    sendJson(res, error.status, {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {})
      }
    })
    return
  }
  sendJson(res, 500, {
    ok: false,
    error: { code: 'internal_error', message: 'Erro interno no Saker Pocket.' }
  })
}

async function readJsonBody(req, limit = 131_072) {
  const contentType = String(req.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  if (contentType !== 'application/json') {
    throw new PocketError(415, 'unsupported_media_type', 'Envie os dados como application/json.')
  }
  let total = 0
  const chunks = []
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) {
      throw new PocketError(413, 'body_too_large', 'Conteúdo grande demais.')
    }
    chunks.push(chunk)
  }
  if (total === 0) {
    return {}
  }
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new PocketError(400, 'invalid_json', 'Corpo da requisição inválido.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PocketError(400, 'invalid_json', 'Corpo da requisição inválido.')
  }
  return parsed
}

function decodeSegments(pathname) {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        throw new PocketError(400, 'bad_request', 'Endereço inválido.')
      }
    })
}

export function createWebServer({
  stateService,
  chatActions,
  security,
  options,
  getTunnel,
  log = () => {},
  startedAt = Date.now()
}) {
  const rateLimiter = createRateLimiter()
  let actualPort = options.port
  if (typeof options.host !== 'string' || !LOOPBACK_HOSTS.has(options.host.trim().toLowerCase())) {
    throw new Error('O servidor do Saker Mobile só pode escutar em 127.0.0.1.')
  }

  const syncTunnelOrigin = async () => {
    const tunnel = getTunnel?.() ?? null
    const status = tunnel?.status
    const url = status?.state === 'running' && typeof status.url === 'string' ? status.url : null
    await security.syncRemoteOrigin(normalizePublicOrigin(url))
  }

  const panelSurface = createPanelSurface({
    security,
    stateService,
    options,
    getTunnel,
    syncTunnelOrigin,
    getPort: () => actualPort,
    sendJson,
    startedAt
  })

  const enforceRateLimit = async (req, route, limit, windowMs = 60_000, extraKey = null) => {
    const key = clientRateLimitKey(req, route)
    if (!rateLimiter.hit(key, limit, windowMs)) {
      await security.recordEvent('rate_limited', 'blocked', { detail: route })
      throw new PocketError(
        429,
        'rate_limited',
        'Muitas tentativas. Aguarde um pouco e tente de novo.'
      )
    }
    if (extraKey && !rateLimiter.hit(`${route}:${extraKey}`, limit, windowMs)) {
      await security.recordEvent('rate_limited', 'blocked', { detail: route })
      throw new PocketError(
        429,
        'rate_limited',
        'Muitas tentativas. Aguarde um pouco e tente de novo.'
      )
    }
  }

  const enforceSameOrigin = (req, { requireCustomHeader = true } = {}) => {
    if (!sameOriginRequest(req, { requireCustomHeader })) {
      throw new PocketError(403, 'invalid_origin', 'Origem da requisição não permitida.')
    }
  }

  const requireRemoteSession = async (req, permission = null) => {
    if (!sameOriginRequest(req, { requireCustomHeader: false })) {
      throw new PocketError(403, 'invalid_origin', 'Origem da requisição não permitida.')
    }
    const origin = requestOrigin(req)
    if (!origin) {
      throw new PocketError(400, 'bad_request', 'Endereço da requisição inválido.')
    }
    const cookies = parseCookies(req.headers.cookie)
    const token = cookies.get(SESSION_COOKIE)
    const authenticated = token ? await security.authenticateSession(token, origin) : null
    if (!authenticated) {
      throw new PocketError(
        401,
        'session_required',
        'Pareie este dispositivo ou reconecte sua sessão.'
      )
    }
    if (permission && !authenticated.permissions.includes(permission)) {
      const device = authenticated.device
      await security.recordEvent('permission_denied', 'failure', {
        deviceId: device?.id ?? null,
        deviceName: device?.name ?? null,
        detail: permission
      })
      throw new PocketError(
        403,
        'permission_denied',
        'Este dispositivo não tem permissão para essa ação.'
      )
    }
    return authenticated
  }

  const handleRequest = async (req, res) => {
    const method = req.method ?? 'GET'
    const rawUrl = req.url ?? '/'
    let parsed
    try {
      parsed = new URL(rawUrl, 'http://127.0.0.1')
    } catch {
      throw new PocketError(400, 'bad_request', 'Requisição inválida.')
    }
    const pathname = parsed.pathname

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true })
      return
    }

    if (handleStaticRequest({ req, res, pathname, method, sendJson })) {
      return
    }

    if (!pathname.startsWith('/api/')) {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'not_found', message: 'Página não encontrada.' }
      })
      return
    }

    await syncTunnelOrigin()
    const segments = decodeSegments(pathname)
    const origin = requestOrigin(req)
    if (!origin) {
      throw new PocketError(400, 'bad_request', 'Endereço da requisição inválido.')
    }

    if (segments[1] === 'painel' || pathname === '/api/painel-info') {
      return await panelSurface.handlePanelRequest({
        req,
        res,
        method,
        pathname,
        segments,
        body: () => readJsonBody(req)
      })
    }

    if (method === 'POST') {
      enforceSameOrigin(req, { requireCustomHeader: true })
    } else if (!sameOriginRequest(req, { requireCustomHeader: false })) {
      throw new PocketError(403, 'invalid_origin', 'Origem da requisição não permitida.')
    }

    if (
      segments[1] === 'pair' &&
      segments[2] === 'start' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await enforceRateLimit(req, 'pair-start', 20)
      const body = await readJsonBody(req)
      try {
        const result = await security.requestPairing({
          invite: body.invite,
          publicKeyJwk: body.publicKeyJwk,
          deviceName: body.deviceName,
          origin
        })
        sendJson(res, 200, { ok: true, ...result })
      } catch (error) {
        await security.recordEvent('pairing_request', 'failure', {
          detail: error instanceof PocketError ? error.code : 'failed'
        })
        throw error
      }
      return
    }

    if (
      segments[1] === 'pair' &&
      segments[2] === 'status' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await enforceRateLimit(req, 'pair-status', 120)
      const body = await readJsonBody(req)
      const result = await security.getPairingStatus({
        requestId: body.requestId,
        pollSecret: body.pollSecret,
        origin
      })
      sendJson(res, 200, { ok: true, ...result })
      return
    }

    if (
      segments[1] === 'pair' &&
      segments[2] === 'cancel' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await enforceRateLimit(req, 'pair-cancel', 60)
      const body = await readJsonBody(req)
      const result = await security.cancelPairing({
        requestId: body.requestId,
        pollSecret: body.pollSecret,
        origin
      })
      sendJson(res, 200, { ok: true, ...result })
      return
    }

    if (
      segments[1] === 'auth' &&
      segments[2] === 'challenge' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await enforceRateLimit(req, 'auth-challenge', 60)
      const body = await readJsonBody(req)
      const result = await security.createAuthChallenge({
        deviceId: body.deviceId,
        origin
      })
      sendJson(res, 200, { ok: true, ...result })
      return
    }

    if (
      segments[1] === 'auth' &&
      segments[2] === 'verify' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await enforceRateLimit(req, 'auth-verify', 20)
      const body = await readJsonBody(req)
      if (typeof body.deviceId === 'string') {
        await enforceRateLimit(req, 'auth-verify-device', 15, 60_000, body.deviceId)
      }
      const result = await security.verifyAuth({
        challengeId: body.challengeId,
        deviceId: body.deviceId,
        signature: body.signature,
        origin
      })
      const maxAge = Math.max(1, Math.floor((result.session.expiresAt - Date.now()) / 1000))
      res.setHeader('Set-Cookie', cookieHeader(req, SESSION_COOKIE, result.sessionToken, maxAge))
      sendJson(res, 200, {
        ok: true,
        device: result.device,
        permissions: result.permissions,
        session: {
          ...result.session,
          absoluteTtlMs: security.sessionTtlMs,
          idleTtlMs: security.sessionIdleTtlMs
        }
      })
      return
    }

    if (
      segments[1] === 'auth' &&
      segments[2] === 'session' &&
      segments.length === 3 &&
      method === 'GET'
    ) {
      const authenticated = await requireRemoteSession(req)
      sendJson(res, 200, {
        ok: true,
        device: authenticated.device,
        permissions: authenticated.permissions,
        session: {
          id: authenticated.session.id,
          createdAt: authenticated.session.createdAt,
          lastSeenAt: authenticated.session.lastSeenAt,
          expiresAt: authenticated.session.expiresAt,
          idleExpiresAt: authenticated.session.idleExpiresAt,
          absoluteTtlMs: security.sessionTtlMs,
          idleTtlMs: security.sessionIdleTtlMs
        }
      })
      return
    }

    if (
      segments[1] === 'auth' &&
      segments[2] === 'refresh' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await requireRemoteSession(req)
      const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE)
      const rotated = await security.rotateSession(token, origin)
      const maxAge = Math.max(1, Math.floor((rotated.session.expiresAt - Date.now()) / 1000))
      res.setHeader('Set-Cookie', cookieHeader(req, SESSION_COOKIE, rotated.sessionToken, maxAge))
      sendJson(res, 200, {
        ok: true,
        device: rotated.device,
        permissions: rotated.permissions,
        session: {
          ...rotated.session,
          absoluteTtlMs: security.sessionTtlMs,
          idleTtlMs: security.sessionIdleTtlMs
        }
      })
      return
    }

    if (
      segments[1] === 'auth' &&
      segments[2] === 'logout' &&
      segments.length === 3 &&
      method === 'POST'
    ) {
      await requireRemoteSession(req)
      const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE)
      await security.revokeSession(token)
      res.setHeader('Set-Cookie', clearCookieHeader(req, SESSION_COOKIE))
      sendJson(res, 200, { ok: true })
      return
    }

    if (segments[1] === 'state' && segments.length === 2 && method === 'GET') {
      await requireRemoteSession(req, 'chats:read')
      const state = await stateService.getState({ maxAgeMs: 700 })
      sendJson(res, 200, { ok: true, ...state, serverTime: Date.now() })
      return
    }

    if (segments[1] === 'chats' && segments[2] && segments[3]) {
      const handle = segments[2]
      if (!HANDLE_PATTERN.test(handle)) {
        throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
      }
      const action = segments[3]
      const transcriptHide = action === 'transcript' && segments[4] === 'hide'
      const requiredPermission = transcriptHide
        ? ROUTE_PERMISSIONS.get('hide')
        : ROUTE_PERMISSIONS.get(action)
      if (!requiredPermission) {
        throw new PocketError(404, 'not_found', 'Rota não encontrada.')
      }
      const routeShapeOk =
        ((action === 'screen' || action === 'transcript') && segments.length === 4) ||
        (transcriptHide && segments.length === 5) ||
        (action !== 'screen' &&
          action !== 'transcript' &&
          action !== 'transcriptHide' &&
          segments.length === 4)
      if (!routeShapeOk) {
        throw new PocketError(404, 'not_found', 'Rota não encontrada.')
      }
      if (action === 'screen' && segments.length === 4 && method === 'GET') {
        await requireRemoteSession(req, requiredPermission)
        const screen = await stateService.getScreen(handle)
        sendJson(res, 200, { ok: true, screen })
        return
      }
      if (action === 'transcript' && segments.length === 4 && method === 'GET') {
        await requireRemoteSession(req, requiredPermission)
        const rawLimit = parsed.searchParams.get('limit')
        let limit = 40
        if (rawLimit !== null) {
          const parsedLimit = Number(rawLimit)
          if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
            throw new PocketError(400, 'invalid_limit', 'Limite de mensagens inválido.')
          }
          limit = Math.min(80, parsedLimit)
        }
        const rawBefore = parsed.searchParams.get('beforeOffset')
        let beforeOffset
        if (rawBefore !== null) {
          const parsedBefore = Number(rawBefore)
          if (!Number.isInteger(parsedBefore) || parsedBefore < 0) {
            throw new PocketError(400, 'invalid_before_offset', 'Posição anterior inválida.')
          }
          beforeOffset = parsedBefore
        }
        const transcript = await stateService.getTranscript(handle, {
          limit,
          ...(beforeOffset !== undefined ? { beforeOffset } : {})
        })
        sendJson(res, 200, { ok: true, transcript })
        return
      }
      if (transcriptHide && method === 'POST') {
        await requireRemoteSession(req, requiredPermission)
        const body = await readJsonBody(req)
        const result = stateService.hideTranscriptMessage(handle, body?.messageId)
        sendJson(res, 200, { ok: true, hidden: result })
        return
      }
      const actionMethod = method === 'POST' && segments.length === 4
      if (action === 'attachments' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        const body = await readJsonBody(req)
        const result = await chatActions.syncPendingAttachments(handle, body?.attachmentIds)
        sendJson(res, 200, { ok: true, attachments: result })
        return
      }
      if (action === 'message' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        const body = await readJsonBody(req)
        const result = await chatActions.sendMessage(handle, body?.text)
        sendJson(res, 200, { ok: true, send: result })
        return
      }
      if (action === 'interrupt' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        await readJsonBody(req)
        const result = await chatActions.interrupt(handle)
        sendJson(res, 200, { ok: true, interrupt: result })
        return
      }
      if (action === 'submit' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        await readJsonBody(req)
        const result = await chatActions.submitPending(handle)
        sendJson(res, 200, { ok: true, submit: result })
        return
      }
      if (action === 'prompt' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        const body = await readJsonBody(req)
        const result = await chatActions.respondToPrompt(handle, body)
        sendJson(res, 200, { ok: true, prompt: result })
        return
      }
      if (action === 'image' && actionMethod) {
        await requireRemoteSession(req, requiredPermission)
        const body = await readJsonBody(req, 26 * 1024 * 1024)
        const result = await chatActions.attachImage(handle, body)
        sendJson(res, 200, { ok: true, image: result })
        return
      }
    }

    throw new PocketError(404, 'not_found', 'Rota não encontrada.')
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (error instanceof PocketError && error.status >= 500) {
        log(`${req.method} ${req.url?.split('?')[0]} -> ${error.status} ${error.code}`)
      } else if (!(error instanceof PocketError)) {
        log(
          `Erro inesperado em ${req.method} ${req.url?.split('?')[0]}: ${error?.message ?? 'erro'}`
        )
      }
      if (error instanceof PocketError && error.status === 401) {
        try {
          res.setHeader('Set-Cookie', clearCookieHeader(req, SESSION_COOKIE))
        } catch {
          // ignore
        }
      }
      sendError(res, error)
    })
  })

  server.headersTimeout = 20_000
  server.requestTimeout = 60_000

  server.on('upgrade', (_req, socket) => {
    try {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    } catch {
      // ignore
    }
  })

  server.on('clientError', (_error, socket) => {
    try {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    } catch {
      // ignore
    }
  })

  const listen = async (port, attempt = 0) =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening)
        if (error.code === 'EADDRINUSE' && !options.portExplicit && attempt < 20) {
          listen(port + 1, attempt + 1).then(resolve, reject)
          return
        }
        reject(
          new Error(
            error.code === 'EADDRINUSE'
              ? `A porta ${port} já está em uso. Use --porta <n> para escolher outra.`
              : `Não consegui abrir o servidor local: ${error.message}`
          )
        )
      }
      const onListening = () => {
        server.off('error', onError)
        actualPort = server.address().port
        resolve(actualPort)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(port, options.host)
    })

  return {
    server,
    listen: () => listen(options.port),
    get port() {
      return actualPort
    },
    buildPanelInfo: panelSurface.buildPanelInfo,
    syncTunnelOrigin,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
  }
}
