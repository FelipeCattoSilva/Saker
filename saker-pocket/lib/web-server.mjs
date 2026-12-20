import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { getLanAddresses, PUBLIC_DIR } from './config.mjs'
import { PocketError } from './pocket-error.mjs'

const require = createRequire(import.meta.url)
let qrcode = null
try {
  qrcode = require('qrcode')
} catch {
  qrcode = null
}

const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2']
])

const STATIC_ROUTES = new Map([
  ['/', { file: 'index.html', cache: 'no-cache' }],
  ['/index.html', { file: 'index.html', cache: 'no-cache' }],
  ['/app.js', { file: 'app.js', cache: 'no-cache' }],
  ['/api.js', { file: 'api.js', cache: 'no-cache' }],
  ['/markdown.js', { file: 'markdown.js', cache: 'no-cache' }],
  ['/styles.css', { file: 'styles.css', cache: 'no-cache' }],
  ['/manifest.webmanifest', { file: 'manifest.webmanifest', cache: 'no-cache' }],
  ['/sw.js', { file: 'sw.js', cache: 'no-cache' }],
  ['/painel', { file: 'painel.html', cache: 'no-cache' }],
  ['/painel.html', { file: 'painel.html', cache: 'no-cache' }],
  ['/painel.js', { file: 'painel.js', cache: 'no-cache' }],
  ['/icons/icon-192.png', { file: 'icons/icon-192.png', cache: 'public, max-age=86400' }],
  ['/icons/icon-512.png', { file: 'icons/icon-512.png', cache: 'public, max-age=86400' }],
  [
    '/icons/apple-touch-icon.png',
    { file: 'icons/apple-touch-icon.png', cache: 'public, max-age=86400' }
  ],
  ['/icons/favicon.png', { file: 'icons/favicon.png', cache: 'public, max-age=86400' }],
  ['/favicon.ico', { file: 'icons/favicon.png', cache: 'public, max-age=86400' }],
  [
    '/fonts/Geist-Variable.woff2',
    { file: 'fonts/Geist-Variable.woff2', cache: 'public, max-age=86400' }
  ]
])

const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ')

function setSecurityHeaders(res, isHtml = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()')
  if (isHtml) {
    res.setHeader('Content-Security-Policy', HTML_CSP)
  }
}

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

function tokenMatches(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return false
  }
  const expectedBytes = Buffer.from(expected)
  const providedBytes = Buffer.from(provided)
  return (
    expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes)
  )
}

async function readJsonBody(req, limit = 131_072) {
  let total = 0
  const chunks = []
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) {
      throw new PocketError(413, 'body_too_large', 'Mensagem grande demais.')
    }
    chunks.push(chunk)
  }
  if (total === 0) {
    return {}
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new PocketError(400, 'invalid_json', 'Corpo da requisição inválido.')
  }
}

function readStaticFile(file) {
  const root = normalize(PUBLIC_DIR)
  const resolved = normalize(join(root, file))
  if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
    return null
  }
  if (!existsSync(resolved)) {
    return null
  }
  try {
    return readFileSync(resolved)
  } catch {
    return null
  }
}

export function createWebServer({
  stateService,
  chatActions,
  token,
  options,
  getTunnel,
  log = () => {},
  startedAt = Date.now()
}) {
  const staticCache = new Map()
  const qrCache = new Map()
  let actualPort = options.port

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
    const tunnel = getTunnel?.() ?? null
    const tunnelStatus = tunnel
      ? tunnel.status
      : { enabled: false, state: 'disabled', url: null, error: null, attempt: 0 }
    const publicUrl = tunnelStatus.state === 'running' ? tunnelStatus.url : null
    const localHost =
      options.host === '0.0.0.0' || options.host === '::' ? '127.0.0.1' : options.host
    const localBase = `http://${localHost}:${actualPort}`
    const lanBases =
      options.host === '0.0.0.0' || options.host === '::'
        ? getLanAddresses().map((address) => `http://${address}:${actualPort}`)
        : []
    const withToken = (base) => `${base}/#t=${token}`
    const links = {
      public: publicUrl ? withToken(publicUrl) : null,
      lan: lanBases.map(withToken),
      local: withToken(localBase)
    }
    const primaryUrl = links.public ?? links.lan[0] ?? links.local
    const qrDataUrl = await makeQr(primaryUrl)
    const state = await stateService.getState({ maxAgeMs: 1200 })
    return {
      ok: true,
      startedAt,
      links,
      primaryUrl,
      qrDataUrl,
      tunnel: {
        enabled: tunnelStatus.enabled === true,
        state: tunnelStatus.state,
        error: tunnelStatus.error ?? null,
        attempt: tunnelStatus.attempt ?? 0,
        url: publicUrl
      },
      lanAvailable: links.lan.length > 0,
      lanAddresses: getLanAddresses(),
      saker: {
        connected: state.connected === true,
        error: state.error ?? null,
        sessionCount: state.sessionCount ?? 0,
        projectCount: state.projectCount ?? 0
      },
      localPanelUrl: `${localBase}/painel#t=${token}`
    }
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
      sendJson(res, 200, { ok: true, app: 'Saker Pocket', time: Date.now() })
      return
    }

    const staticEntry = STATIC_ROUTES.get(pathname)
    if (staticEntry && (method === 'GET' || method === 'HEAD')) {
      const isHtml = staticEntry.file.endsWith('.html')
      res.setHeader(
        'Content-Type',
        CONTENT_TYPES.get(extname(staticEntry.file)) ?? 'application/octet-stream'
      )
      res.setHeader('Cache-Control', staticEntry.cache)
      setSecurityHeaders(res, isHtml)
      if (method === 'HEAD') {
        res.statusCode = 200
        res.end()
        return
      }
      let body = staticCache.get(staticEntry.file)
      if (!body) {
        body = readStaticFile(staticEntry.file)
        if (body) {
          staticCache.set(staticEntry.file, body)
        }
      }
      if (!body) {
        sendJson(res, 404, {
          ok: false,
          error: { code: 'not_found', message: 'Arquivo não encontrado.' }
        })
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Length', body.length)
      res.end(body)
      return
    }

    if (!pathname.startsWith('/api/')) {
      sendJson(res, 404, {
        ok: false,
        error: { code: 'not_found', message: 'Página não encontrada.' }
      })
      return
    }

    const authHeader = req.headers.authorization ?? ''
    const authMatch = /^Bearer\s+(.+)$/i.exec(authHeader)
    if (!tokenMatches(token, authMatch?.[1]?.trim() ?? '')) {
      throw new PocketError(401, 'unauthorized', 'Código de acesso inválido ou expirado.')
    }

    const segments = pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => {
        try {
          return decodeURIComponent(segment)
        } catch {
          throw new PocketError(400, 'bad_request', 'Endereço inválido.')
        }
      })

    if (segments[1] === 'state' && segments.length === 2 && method === 'GET') {
      const state = await stateService.getState({ maxAgeMs: 700 })
      sendJson(res, 200, { ok: true, ...state, serverTime: Date.now() })
      return
    }

    if (segments[1] === 'painel-info' && segments.length === 2 && method === 'GET') {
      sendJson(res, 200, await buildPanelInfo())
      return
    }

    if (segments[1] === 'chats' && segments[2] && segments[3]) {
      const handle = segments[2]
      const action = segments[3]
      if (action === 'screen' && segments.length === 4 && method === 'GET') {
        const screen = await stateService.getScreen(handle)
        sendJson(res, 200, { ok: true, screen })
        return
      }
      if (action === 'transcript' && segments.length === 4 && method === 'GET') {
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
      if (
        action === 'transcript' &&
        segments.length === 5 &&
        segments[4] === 'hide' &&
        method === 'POST'
      ) {
        const body = await readJsonBody(req)
        const result = stateService.hideTranscriptMessage(handle, body?.messageId)
        sendJson(res, 200, { ok: true, hidden: result })
        return
      }
      if (action === 'attachments' && segments.length === 4 && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await chatActions.syncPendingAttachments(handle, body?.attachmentIds)
        sendJson(res, 200, { ok: true, attachments: result })
        return
      }
      if (action === 'message' && segments.length === 4 && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await chatActions.sendMessage(handle, body?.text)
        sendJson(res, 200, { ok: true, send: result })
        return
      }
      if (action === 'interrupt' && segments.length === 4 && method === 'POST') {
        await readJsonBody(req)
        const result = await chatActions.interrupt(handle)
        sendJson(res, 200, { ok: true, interrupt: result })
        return
      }
      if (action === 'submit' && segments.length === 4 && method === 'POST') {
        await readJsonBody(req)
        const result = await chatActions.submitPending(handle)
        sendJson(res, 200, { ok: true, submit: result })
        return
      }
      if (action === 'prompt' && segments.length === 4 && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await chatActions.respondToPrompt(handle, body)
        sendJson(res, 200, { ok: true, prompt: result })
        return
      }
      if (action === 'image' && segments.length === 4 && method === 'POST') {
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
        log(`Erro inesperado em ${req.method} ${req.url?.split('?')[0]}: ${error?.stack ?? error}`)
      }
      sendError(res, error)
    })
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
    buildPanelInfo,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
  }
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
