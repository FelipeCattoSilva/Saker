const TOKEN_KEY = 'saker-pocket.token'

export class ApiError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setStoredToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // O armazenamento local pode estar bloqueado; o app continua com o token em memória.
  }
}

export function clearStoredToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    // ignore
  }
}

export function parseTokenInput(rawInput) {
  const input = String(rawInput ?? '').trim()
  if (!input) {
    return null
  }
  if (/^[a-f0-9]{32,128}$/i.test(input)) {
    return input
  }
  const fromUrl = (value) => {
    try {
      const url = new URL(value)
      const hash = url.hash.replace(/^#/, '')
      if (hash.startsWith('t=')) {
        const token = new URLSearchParams(hash).get('t')
        if (token) {
          return token
        }
      }
      const direct = url.searchParams.get('t')
      if (direct) {
        return direct
      }
      const match = /[#?&]t=([^&\s]+)/.exec(value)
      return match ? decodeURIComponent(match[1]) : null
    } catch {
      return null
    }
  }
  return fromUrl(input)
}

export function bootstrapTokenFromLocation() {
  let candidate = ''
  try {
    const params = new URLSearchParams(location.search)
    if (params.get('t')) {
      candidate = params.get('t')
      params.delete('t')
      const query = params.toString()
      history.replaceState(
        null,
        '',
        `${location.pathname}${query ? `?${query}` : ''}${location.hash}`
      )
    }
  } catch {
    // ignore
  }
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : ''
  if (hash.startsWith('t=')) {
    const params = new URLSearchParams(hash)
    const fromHash = params.get('t')
    if (fromHash) {
      candidate = fromHash
    }
    const nextRoute = hash.replace(/(?:^|&)t=[^&]*/i, '').replace(/^&/, '')
    history.replaceState(
      null,
      '',
      `${location.pathname}${location.search}${nextRoute ? `#${nextRoute}` : '#/'}`
    )
  }
  if (candidate) {
    setStoredToken(candidate)
    return candidate
  }
  return getStoredToken()
}

export async function apiRequest(path, { method = 'GET', body, token, timeoutMs = 15000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    try {
      response = await fetch(path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: controller.signal
      })
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new ApiError(0, 'timeout', 'O Saker Pocket demorou para responder.')
      }
      throw new ApiError(0, 'network_error', 'Sem conexão com o Saker Pocket.')
    }
    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok || payload?.ok === false) {
      const info = payload?.error ?? {}
      throw new ApiError(
        response.status,
        typeof info.code === 'string' ? info.code : 'http_error',
        typeof info.message === 'string' ? info.message : `Erro ${response.status}.`,
        info.details
      )
    }
    return payload
  } finally {
    clearTimeout(timer)
  }
}
