const DB_NAME = 'saker-pocket-credentials-v1'
const STORE_NAME = 'devices'
const CREDENTIAL_KEY = 'current'
const LEGACY_TOKEN_KEY = 'saker-pocket.token'

try {
  localStorage.removeItem(LEGACY_TOKEN_KEY)
} catch {
  // O armazenamento local pode estar bloqueado.
}

export class ApiError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function openCredentialDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(
        new Error('Este navegador não oferece armazenamento seguro para a chave do dispositivo.')
      )
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(request.error ?? new Error('Não consegui abrir o armazenamento local.'))
  })
}

async function withCredentialStore(mode, operation) {
  const db = await openCredentialDb()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode)
      const store = transaction.objectStore(STORE_NAME)
      const request = operation(store)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Falha no armazenamento local.'))
    })
  } finally {
    db.close()
  }
}

export async function loadDeviceCredentials() {
  try {
    const record = await withCredentialStore('readonly', (store) => store.get(CREDENTIAL_KEY))
    if (!record || typeof record.deviceId !== 'string' || !record.privateKey) {
      return null
    }
    return record
  } catch {
    return null
  }
}

export async function storeDeviceCredentials(record) {
  await withCredentialStore('readwrite', (store) => store.put(record, CREDENTIAL_KEY))
}

export async function clearDeviceCredentials() {
  try {
    await withCredentialStore('readwrite', (store) => store.delete(CREDENTIAL_KEY))
  } catch {
    // ignore
  }
}

function bufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBuffer(value) {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

export async function generateDeviceKey() {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Este navegador não oferece Web Crypto. Use um navegador atualizado em HTTPS.')
  }
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify'
  ])
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey)
  return { privateKey: keyPair.privateKey, publicKeyJwk }
}

export async function signChallenge(privateKey, challenge) {
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(challenge)
  )
  return bufferToBase64Url(signature)
}

export function consumePairingInviteFromLocation() {
  let candidate = ''
  try {
    const hash = location.hash.startsWith('#') ? location.hash.slice(1) : ''
    if (hash.includes('pair=')) {
      const params = new URLSearchParams(hash)
      const pair = params.get('pair')
      if (pair) {
        candidate = pair
      }
      params.delete('pair')
      const rest = params.toString()
      history.replaceState(
        null,
        '',
        `${location.pathname}${location.search}${rest ? `#${rest}` : '#/'}`
      )
    } else if (hash.startsWith('t=') || hash.includes('&t=')) {
      const params = new URLSearchParams(hash)
      params.delete('t')
      const rest = params.toString()
      history.replaceState(
        null,
        '',
        `${location.pathname}${location.search}${rest ? `#${rest}` : '#/'}`
      )
    }
  } catch {
    // ignore
  }
  return candidate
}

export function parsePairingInviteInput(rawInput) {
  const input = String(rawInput ?? '').trim()
  if (!input) {
    return null
  }
  if (/^[A-Za-z0-9_-]{24,128}$/.test(input)) {
    return input
  }
  try {
    const url = new URL(input)
    const hash = url.hash.replace(/^#/, '')
    const params = new URLSearchParams(hash)
    const pair = params.get('pair')
    if (pair && /^[A-Za-z0-9_-]{24,128}$/.test(pair)) {
      return pair
    }
  } catch {
    return null
  }
  return null
}

export async function apiRequest(path, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    try {
      response = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-Saker-Request': '1',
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

export async function getCurrentSession() {
  return apiRequest('/api/auth/session')
}

export async function refreshCurrentSession() {
  return apiRequest('/api/auth/refresh', { method: 'POST' })
}

export async function logoutCurrentSession() {
  await apiRequest('/api/auth/logout', { method: 'POST' })
}

export async function authenticateWithDevice(deviceId, privateKey) {
  const challenge = await apiRequest('/api/auth/challenge', {
    method: 'POST',
    body: { deviceId }
  })
  const signature = await signChallenge(privateKey, challenge.challenge)
  return apiRequest('/api/auth/verify', {
    method: 'POST',
    body: {
      challengeId: challenge.challengeId,
      deviceId,
      signature
    }
  })
}

export async function authenticateStoredDevice() {
  const record = await loadDeviceCredentials()
  if (!record) {
    return null
  }
  const auth = await authenticateWithDevice(record.deviceId, record.privateKey)
  return { record, auth }
}

export async function startPairingRequest(inviteToken, deviceName = 'Celular') {
  const keys = await generateDeviceKey()
  const response = await apiRequest('/api/pair/start', {
    method: 'POST',
    body: {
      invite: inviteToken,
      publicKeyJwk: keys.publicKeyJwk,
      deviceName
    }
  })
  return { ...response, privateKey: keys.privateKey }
}

export async function getPairingStatus(requestId, pollSecret) {
  return apiRequest('/api/pair/status', {
    method: 'POST',
    body: { requestId, pollSecret }
  })
}

export async function finishPairingRequest({ deviceId, privateKey }) {
  await storeDeviceCredentials({ deviceId, privateKey, pairedAt: Date.now() })
  const auth = await authenticateWithDevice(deviceId, privateKey)
  return { record: { deviceId, privateKey }, auth }
}

export { base64UrlToBuffer }
