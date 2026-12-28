import { afterEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import {
  base64UrlToBuffer,
  consumePairingInviteFromLocation,
  generateDeviceKey,
  parsePairingInviteInput,
  signChallenge
} from '../../saker-pocket/public/api.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Saker Pocket browser pairing client', () => {
  it('generates a non-extractable ECDSA key and signs challenges', async () => {
    const { privateKey, publicKeyJwk } = await generateDeviceKey()
    expect(privateKey.extractable).toBe(false)
    expect(publicKeyJwk.kty).toBe('EC')
    expect(publicKeyJwk.crv).toBe('P-256')
    const challenge = 'saker-mobile-auth-v1\ndesafio'
    const signature = await signChallenge(privateKey, challenge)
    const publicKey = await webcrypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    )
    const valid = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64UrlToBuffer(signature),
      new TextEncoder().encode(challenge)
    )
    expect(valid).toBe(true)
  })

  it('accepts only temporary pair links and strips old permanent tokens', () => {
    const token = 'a'.repeat(43)
    expect(parsePairingInviteInput(`https://abc.trycloudflare.com/#pair=${token}`)).toBe(token)
    expect(parsePairingInviteInput(token)).toBe(token)
    expect(parsePairingInviteInput(`https://abc.trycloudflare.com/#t=${'b'.repeat(64)}`)).toBeNull()
    const replaceState = vi.fn()
    vi.stubGlobal('location', { hash: `#pair=${token}`, pathname: '/', search: '' })
    vi.stubGlobal('history', { replaceState })
    expect(consumePairingInviteFromLocation()).toBe(token)
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#/')

    replaceState.mockClear()
    vi.stubGlobal('location', { hash: `#t=${'b'.repeat(64)}`, pathname: '/', search: '' })
    expect(consumePairingInviteFromLocation()).toBe('')
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#/')
  })
})
