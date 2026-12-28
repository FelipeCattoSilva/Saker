import { createHash } from 'node:crypto'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])
const HOST_PATTERN = /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i

export function parseCookies(header) {
  const cookies = new Map()
  if (typeof header !== 'string' || !header) {
    return cookies
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) {
      continue
    }
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (name) {
      cookies.set(name, value)
    }
  }
  return cookies
}

export function requestScheme(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase()
  if (forwarded === 'https') {
    return 'https'
  }
  return req.socket?.encrypted ? 'https' : 'http'
}

export function requestHost(req) {
  const raw = String(req.headers.host ?? '')
    .trim()
    .toLowerCase()
  if (!raw || raw.length > 255 || !HOST_PATTERN.test(raw)) {
    return null
  }
  return raw
}

export function requestOrigin(req) {
  const host = requestHost(req)
  return host ? `${requestScheme(req)}://${host}` : null
}

export function normalizePublicOrigin(value) {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim().replace(/\/+$/, '')
  if (/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  if (/^[a-z0-9][a-z0-9-]*\.trycloudflare\.com$/i.test(trimmed)) {
    return `https://${trimmed.toLowerCase()}`
  }
  return null
}

export function hostnameFromHost(host) {
  if (typeof host !== 'string' || !host) {
    return ''
  }
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    return end === -1 ? '' : host.slice(1, end)
  }
  return host.split(':')[0]
}

export function isLocalPanelRequest(req) {
  const host = requestHost(req)
  if (!host || !LOOPBACK_HOSTS.has(hostnameFromHost(host))) {
    return false
  }
  return !(
    req.headers['cf-connecting-ip'] ||
    req.headers['cf-ray'] ||
    req.headers['x-forwarded-for'] ||
    req.headers['x-forwarded-proto'] ||
    req.headers['x-forwarded-host']
  )
}

export function sameOriginRequest(
  req,
  { requireCustomHeader = false, requireOrigin = false } = {}
) {
  const expected = requestOrigin(req)
  if (!expected) {
    return false
  }
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin) {
    if (origin.trim().toLowerCase() !== expected) {
      return false
    }
  } else if (requireOrigin) {
    return false
  }
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '')
    .trim()
    .toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false
  }
  if (requireCustomHeader && String(req.headers['x-saker-request'] ?? '') !== '1') {
    return false
  }
  return true
}

export function cookieHeader(req, name, value, maxAgeSeconds) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ]
  if (requestScheme(req) === 'https') {
    parts.push('Secure')
  }
  return parts.join('; ')
}

export function clearCookieHeader(req, name) {
  return cookieHeader(req, name, '', 0)
}

export function hashToken(token) {
  return createHash('sha256')
    .update(String(token ?? ''))
    .digest('base64url')
}

export function createRateLimiter({ now = () => Date.now() } = {}) {
  const buckets = new Map()
  const prune = (current) => {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= current) {
        buckets.delete(key)
      }
    }
  }
  let lastPrune = now()
  return {
    hit(key, limit, windowMs) {
      const current = now()
      if (current - lastPrune > 60_000) {
        prune(current)
        lastPrune = current
      }
      const existing = buckets.get(key)
      if (!existing || existing.resetAt <= current) {
        buckets.set(key, { count: 1, resetAt: current + windowMs })
        return true
      }
      if (existing.count >= limit) {
        return false
      }
      existing.count += 1
      return true
    },
    reset(key) {
      buckets.delete(key)
    }
  }
}

export function clientRateLimitKey(req, route) {
  const forwarded = String(req.headers['cf-connecting-ip'] ?? '')
    .split(',')[0]
    .trim()
  const address = forwarded || req.socket?.remoteAddress || 'unknown'
  return `${route}:${address}`
}
