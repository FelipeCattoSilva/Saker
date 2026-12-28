import { createHash, timingSafeEqual, webcrypto } from 'node:crypto'
import { PocketError } from './pocket-error.mjs'
import { ALL_DEVICE_PERMISSIONS } from './security-store.mjs'

export const subtle = webcrypto.subtle
export const encoder = new TextEncoder()
export const MAX_PENDING_REQUESTS = 1
export const MAX_CHALLENGES = 200
export const MAX_HISTORY = 200
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

export const PAIRING_INVITE_TTL_MS = 2 * 60 * 1000
export const PAIRING_REQUEST_TTL_MS = 5 * 60 * 1000
export const AUTH_CHALLENGE_TTL_MS = 90 * 1000
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000
export const MAX_DEVICES_LIMIT = 10

export function b64url(value) {
  return Buffer.from(value).toString('base64url')
}

export function fromB64url(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || !BASE64URL_PATTERN.test(value)) {
    return null
  }
  try {
    return Buffer.from(value, 'base64url')
  } catch {
    return null
  }
}

export function sha256(value) {
  return createHash('sha256').update(value).digest()
}

export function safeEqualText(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return false
  }
  const expectedBytes = Buffer.from(expected)
  const providedBytes = Buffer.from(provided)
  return (
    expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes)
  )
}

export function safeName(value, fallback = 'Celular') {
  if (typeof value !== 'string') {
    return fallback
  }
  let cleaned = ''
  for (const character of value.slice(0, 120)) {
    const code = character.charCodeAt(0)
    if (code >= 32 && code !== 127) {
      cleaned += character
    }
  }
  cleaned = cleaned.trim().slice(0, 60)
  return cleaned || fallback
}

export function sanitizeKeyJwk(jwk) {
  if (!jwk || typeof jwk !== 'object') {
    return null
  }
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') {
    return null
  }
  const { x, y } = jwk
  if (typeof x !== 'string' || typeof y !== 'string') {
    return null
  }
  const xBytes = fromB64url(x)
  const yBytes = fromB64url(y)
  if (xBytes?.length !== 32 || yBytes?.length !== 32) {
    return null
  }
  return { kty: 'EC', crv: 'P-256', x, y, ext: true, key_ops: ['verify'] }
}

export async function importDevicePublicKey(jwk) {
  const sanitized = sanitizeKeyJwk(jwk)
  if (!sanitized) {
    throw new PocketError(400, 'invalid_device_key', 'Chave pública do dispositivo inválida.')
  }
  return subtle.importKey('jwk', sanitized, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'verify'
  ])
}

export function sanitizeDevice(device) {
  return {
    id: device.id,
    name: device.name,
    createdAt: device.createdAt,
    lastAccessAt: device.lastAccessAt ?? null,
    permissions: [...device.permissions]
  }
}

export function sanitizeSession(session) {
  return {
    id: session.id,
    deviceId: session.deviceId,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
    expiresAt: session.expiresAt,
    idleExpiresAt: session.idleExpiresAt
  }
}

export function sanitizePending(pending) {
  return {
    id: pending.id,
    deviceName: pending.deviceName,
    verificationCode: pending.verificationCode,
    requestedAt: pending.createdAt,
    expiresAt: pending.expiresAt
  }
}

export function validatePermissions(value) {
  if (!Array.isArray(value)) {
    throw new PocketError(400, 'invalid_permissions', 'Permissões do dispositivo inválidas.')
  }
  const unique = [...new Set(value)]
  const allowed = new Set(ALL_DEVICE_PERMISSIONS)
  if (unique.some((entry) => typeof entry !== 'string' || !allowed.has(entry))) {
    throw new PocketError(400, 'invalid_permissions', 'Permissões do dispositivo inválidas.')
  }
  return unique
}
