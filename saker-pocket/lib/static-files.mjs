import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { PUBLIC_DIR } from './config.mjs'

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

const staticCache = new Map()

export function setSecurityHeaders(res, isHtml = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()')
  if (isHtml) {
    res.setHeader('Content-Security-Policy', HTML_CSP)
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

export function handleStaticRequest({ res, pathname, method, sendJson }) {
  const staticEntry = STATIC_ROUTES.get(pathname)
  if (!staticEntry || (method !== 'GET' && method !== 'HEAD')) {
    return false
  }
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
    return true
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
    return true
  }
  res.statusCode = 200
  res.setHeader('Content-Length', body.length)
  res.end(body)
  return true
}
