import { afterEach, describe, expect, it } from 'vitest'
import { webcrypto } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RemoteSecurity } from '../../saker-pocket/lib/remote-security.mjs'
import {
  QuickTunnel,
  buildCloudflaredTunnelArgs,
  cloudflaredSupportsAllowedMail,
  sanitizeTunnelDetail
} from '../../saker-pocket/lib/tunnel.mjs'
import {
  createHarness,
  cleanupHarnesses,
  readCookie,
  request,
  sign
} from './saker-remote-security-harness.mjs'

afterEach(cleanupHarnesses)

describe('Saker remote access security operations', () => {
  it('revokes devices and sessions immediately, including emergency lock', async () => {
    const harness = await createHarness()
    const paired = await harness.pair()
    expect((await harness.request({ path: '/api/state', cookie: paired.cookie })).status).toBe(200)
    await harness.security.revokeAllSessions()
    expect((await harness.request({ path: '/api/state', cookie: paired.cookie })).status).toBe(401)
    const challenge = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    expect(challenge.status).toBe(200)
    const verify = await harness.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challenge.body.challengeId,
        deviceId: paired.deviceId,
        signature: await sign(paired.keyPair.privateKey, challenge.body.challenge)
      }
    })
    expect(verify.status).toBe(200)
    const freshCookie = readCookie(verify)
    expect((await harness.request({ path: '/api/state', cookie: freshCookie })).status).toBe(200)
    await harness.security.revokeDevice(paired.deviceId)
    expect((await harness.request({ path: '/api/state', cookie: freshCookie })).status).toBe(401)
    const revokedChallenge = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    expect(revokedChallenge.status).toBe(401)
    const second = await harness.pair('Outro celular')
    expect((await harness.request({ path: '/api/state', cookie: second.cookie })).status).toBe(200)
    await harness.security.emergencyLock()
    expect((await harness.request({ path: '/api/state', cookie: second.cookie })).status).toBe(401)
    const afterLock = await harness.security.getManagementSnapshot()
    expect(afterLock.devices).toHaveLength(0)
    expect(afterLock.sessions).toHaveLength(0)
    expect(afterLock.history.some((entry) => entry.type === 'emergency_lock')).toBe(true)
    const emergencyRemote = await harness.request({
      method: 'POST',
      path: '/api/painel/emergency-lock',
      cookie: second.cookie,
      body: {}
    })
    expect(emergencyRemote.status).toBe(403)
  })

  it('requires a new pairing when the tunnel origin changes', async () => {
    const harness = await createHarness()
    const paired = await harness.pair()
    const previousHost = harness.host
    harness.setTunnelHost('origin-b.trycloudflare.com')
    await harness.web.syncTunnelOrigin()
    const oldCookieNewOrigin = await harness.request({
      path: '/api/state',
      cookie: paired.cookie
    })
    expect(oldCookieNewOrigin.status).toBe(401)
    const oldCookieOldOrigin = await harness.request({
      path: '/api/state',
      host: previousHost,
      cookie: paired.cookie
    })
    expect(oldCookieOldOrigin.status).toBe(401)
    const oldDeviceChallenge = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    expect(oldDeviceChallenge.status).toBe(401)
    const snapshot = await harness.security.getManagementSnapshot()
    expect(snapshot.devices).toHaveLength(0)
    const newDevice = await harness.pair('Celular novo')
    expect(newDevice.deviceId).not.toBe(paired.deviceId)
    expect((await harness.request({ path: '/api/state', cookie: newDevice.cookie })).status).toBe(
      200
    )
  })

  it('persists devices across restart but invalidates old in-memory sessions', async () => {
    const first = await createHarness()
    const paired = await first.pair()
    const dir = first.dir
    const file = first.file
    const host = first.host
    const startTime = first.clock
    await first.close()
    const restarted = await createHarness({ dir, file, host, startTime })
    const oldSession = await restarted.request({ path: '/api/state', cookie: paired.cookie })
    expect(oldSession.status).toBe(401)
    const challenge = await restarted.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    expect(challenge.status).toBe(200)
    const verify = await restarted.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challenge.body.challengeId,
        deviceId: paired.deviceId,
        signature: await sign(paired.keyPair.privateKey, challenge.body.challenge)
      }
    })
    expect(verify.status).toBe(200)
    const snapshot = await restarted.security.getManagementSnapshot()
    expect(snapshot.devices).toHaveLength(1)
  })

  it('expires invitations, pairing requests and challenges without reuse', async () => {
    const harness = await createHarness({
      inviteTtlMs: 1000,
      pairingRequestTtlMs: 5000,
      challengeTtlMs: 1000
    })
    const firstInvite = await harness.security.ensureInvitation()
    harness.advance(1001)
    const secondInvite = await harness.security.ensureInvitation()
    expect(secondInvite.token).not.toBe(firstInvite.token)
    const keyPair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )
    const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey)
    const staleInvite = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: firstInvite.token, publicKeyJwk, deviceName: 'Celular' }
    })
    expect(staleInvite.status).toBe(401)
    const start = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: secondInvite.token, publicKeyJwk, deviceName: 'Celular' }
    })
    expect(start.status).toBe(200)
    harness.advance(5001)
    const expiredStatus = await harness.request({
      method: 'POST',
      path: '/api/pair/status',
      body: { requestId: start.body.requestId, pollSecret: start.body.pollSecret }
    })
    expect(expiredStatus.body.status).toBe('expired')
    await expect(harness.security.approvePairing(start.body.requestId)).rejects.toMatchObject({
      status: 404
    })
    const freshInvite = await harness.security.ensureInvitation()
    expect(freshInvite).not.toBeNull()
    const freshKey = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )
    const freshJwk = await webcrypto.subtle.exportKey('jwk', freshKey.publicKey)
    const freshStart = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: freshInvite.token, publicKeyJwk: freshJwk, deviceName: 'Celular' }
    })
    await harness.security.approvePairing(freshStart.body.requestId)
    const approved = await harness.request({
      method: 'POST',
      path: '/api/pair/status',
      body: { requestId: freshStart.body.requestId, pollSecret: freshStart.body.pollSecret }
    })
    const challenge = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: approved.body.deviceId }
    })
    harness.advance(1001)
    const verify = await harness.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challenge.body.challengeId,
        deviceId: approved.body.deviceId,
        signature: await sign(freshKey.privateKey, challenge.body.challenge)
      }
    })
    expect(verify.status).toBe(401)
  })

  it('allows local panel pairing approval but keeps panel sessions off the tunnel', async () => {
    const harness = await createHarness()
    const localHost = `127.0.0.1:${harness.port}`
    const remotePanel = await harness.request({
      method: 'POST',
      path: '/api/painel/session'
    })
    expect(remotePanel.status).toBe(403)
    const localSession = await request(harness.port, {
      method: 'POST',
      path: '/api/painel/session',
      host: localHost,
      https: false
    })
    expect(localSession.status).toBe(200)
    const panelCookie = readCookie(localSession)
    expect(panelCookie).toContain('saker_panel_session=')
    const localInfoBefore = await request(harness.port, {
      path: '/api/painel-info',
      host: localHost,
      https: false,
      cookie: panelCookie
    })
    expect(localInfoBefore.status).toBe(200)
    expect(localInfoBefore.body.links.public).toContain('/#pair=')
    const invite = await harness.security.ensureInvitation()
    const keyPair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )
    const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey)
    const start = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: invite.token, publicKeyJwk, deviceName: 'Celular painel' }
    })
    expect(start.status).toBe(200)
    const localInfo = await request(harness.port, {
      path: '/api/painel-info',
      host: localHost,
      https: false,
      cookie: panelCookie
    })
    expect(localInfo.status).toBe(200)
    expect(localInfo.body.security.pendingPairings[0].verificationCode).toBe(
      start.body.verificationCode
    )
    const remoteWithPanelCookie = await harness.request({
      path: '/api/painel-info',
      cookie: panelCookie
    })
    expect(remoteWithPanelCookie.status).toBe(403)
    const approve = await request(harness.port, {
      method: 'POST',
      path: '/api/painel/pairing/approve',
      host: localHost,
      https: false,
      cookie: panelCookie,
      body: { requestId: start.body.requestId }
    })
    expect(approve.status).toBe(200)
    const status = await harness.request({
      method: 'POST',
      path: '/api/pair/status',
      body: { requestId: start.body.requestId, pollSecret: start.body.pollSecret }
    })
    expect(status.body.status).toBe('approved')
  })

  it('rate limits repeated authentication failures and records history', async () => {
    const harness = await createHarness()
    let last = null
    for (let attempt = 0; attempt < 22; attempt += 1) {
      last = await harness.request({
        method: 'POST',
        path: '/api/auth/verify',
        body: { challengeId: 'inexistente', deviceId: 'dispositivo-x', signature: 'AAAA' }
      })
    }
    expect(last.status).toBe(429)
    expect(last.body.error.code).toBe('rate_limited')
    const snapshot = await harness.security.getManagementSnapshot()
    expect(snapshot.history.some((entry) => entry.type === 'rate_limited')).toBe(true)
  })

  it('does not start an unprotected tunnel and sanitizes diagnostics', async () => {
    const args = buildCloudflaredTunnelArgs(8787, 'Dono@Example.com')
    expect(args).toContain('--allowed-mail')
    expect(args[args.indexOf('--allowed-mail') + 1]).toBe('dono@example.com')
    expect(args[args.indexOf('--url') + 1]).toBe('http://127.0.0.1:8787')
    expect(args.join(' ')).not.toContain('0.0.0.0')
    const tunnel = new QuickTunnel({ port: 8787, getAllowedEmail: () => '' })
    await tunnel.start()
    expect(tunnel.status.state).toBe('error')
    expect(tunnel.status.protected).toBe(false)
    expect(tunnel.status.error).toContain('e-mail')
    expect(tunnel.child).toBeNull()
    const unsupportedTunnel = new QuickTunnel({
      port: 8787,
      allowedEmail: 'dono@example.com',
      explicitPath: process.execPath
    })
    await unsupportedTunnel.start()
    expect(unsupportedTunnel.status.state).toBe('error')
    expect(unsupportedTunnel.status.protected).toBe(false)
    expect(unsupportedTunnel.status.error).toContain('--allowed-mail')
    expect(unsupportedTunnel.child).toBeNull()
    expect(cloudflaredSupportsAllowedMail(process.execPath)).toBe(false)
    const detail = sanitizeTunnelDetail(
      'erro https://abc.trycloudflare.com/#pair=abc dono@example.com abcdef0123456789abcdef0123456789'
    )
    expect(detail).not.toContain('trycloudflare')
    expect(detail).not.toContain('dono@example.com')
    expect(detail).not.toContain('abcdef0123456789abcdef0123456789')
  })
})

describe('Saker remote security sealed store', () => {
  it('stores the security state through the OS-backed seal adapter', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'saker-security-seal-'))
    try {
      const file = join(dir, 'security.json')
      const seal = async (text) => Buffer.from(text, 'utf8').toString('base64')
      const unseal = async (text) => Buffer.from(text, 'base64').toString('utf8')
      const security = new RemoteSecurity({ file, seal, unseal })
      await security.whenReady()
      await security.updateSettings({ authorizedEmail: 'dono@example.com' })
      const raw = await readFile(file, 'utf8')
      expect(raw).toContain('"sealed":true')
      expect(raw).not.toContain('dono@example.com')
      const reopened = new RemoteSecurity({ file, unseal })
      await reopened.whenReady()
      const snapshot = await reopened.getManagementSnapshot()
      expect(snapshot.authorizedEmail).toBe('dono@example.com')
      const blocked = new RemoteSecurity({ file })
      await expect(blocked.whenReady()).rejects.toThrow()
      await rm(dir, { recursive: true, force: true })
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  })
})
