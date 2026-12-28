import { afterEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import { webcrypto } from 'node:crypto'
import {
  createHarness,
  cleanupHarnesses,
  readCookie,
  request,
  sign
} from './saker-remote-security-harness.mjs'

afterEach(cleanupHarnesses)

describe('Saker remote access security', () => {
  it('never exposes private data to a client that only knows the link', async () => {
    const harness = await createHarness()
    const page = await harness.request({ path: '/' })
    expect(page.status).toBe(200)
    expect(page.text).not.toContain('private-transcript')
    expect(page.text).not.toContain('private-screen')
    const health = await harness.request({ path: '/api/health' })
    expect(health.status).toBe(200)
    expect(health.body).toEqual({ ok: true })

    const state = await harness.request({ path: '/api/state' })
    expect(state.status).toBe(401)
    expect(state.text).not.toContain('private-')
    const transcript = await harness.request({ path: '/api/chats/chat1/transcript' })
    expect(transcript.status).toBe(401)
    const message = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/message',
      body: { text: 'invasor' }
    })
    expect(message.status).toBe(401)
    expect(harness.calls).toEqual([])

    const panel = await harness.request({ path: '/api/painel-info' })
    expect(panel.status).toBe(403)
    const panelSession = await harness.request({
      method: 'POST',
      path: '/api/painel/session'
    })
    expect(panelSession.status).toBe(403)
    const badInvite = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: 'invite-falso', publicKeyJwk: { kty: 'EC' } }
    })
    expect(badInvite.status).toBe(401)

    const upgrade = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: harness.port,
          path: '/api/ws',
          headers: { Host: harness.host, Connection: 'Upgrade', Upgrade: 'websocket' }
        },
        (res) => resolve(res.statusCode)
      )
      req.on('upgrade', () => resolve(101))
      req.on('error', reject)
      req.end()
    })
    expect(upgrade).not.toBe(101)
  })

  it('uses single-use temporary QR and requires local approval', async () => {
    const harness = await createHarness()
    const invite = await harness.security.ensureInvitation()
    expect(invite.token.length).toBeGreaterThan(20)
    const keyPair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )
    const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey)
    const start = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: invite.token, publicKeyJwk, deviceName: 'Celular' }
    })
    expect(start.status).toBe(200)
    expect(start.body.verificationCode).toMatch(/^\d{6}$/)
    const pending = await harness.security.getManagementSnapshot()
    expect(pending.pendingPairings).toHaveLength(1)
    expect(pending.pendingPairings[0].verificationCode).toBe(start.body.verificationCode)
    const reuse = await harness.request({
      method: 'POST',
      path: '/api/pair/start',
      body: { invite: invite.token, publicKeyJwk, deviceName: 'Outro' }
    })
    expect(reuse.status).toBe(409)
    const wrongPoll = await harness.request({
      method: 'POST',
      path: '/api/pair/status',
      body: { requestId: start.body.requestId, pollSecret: 'segredo-errado' }
    })
    expect(wrongPoll.status).toBe(401)
    const remoteApprove = await harness.request({
      method: 'POST',
      path: '/api/painel/pairing/approve',
      body: { requestId: start.body.requestId }
    })
    expect(remoteApprove.status).toBe(403)
    const unknownApprove = await harness.request({
      method: 'POST',
      path: '/api/pair/approve',
      body: { requestId: start.body.requestId }
    })
    expect(unknownApprove.status).toBe(404)
    await harness.security.rejectPairing(start.body.requestId)
    const rejected = await harness.request({
      method: 'POST',
      path: '/api/pair/status',
      body: { requestId: start.body.requestId, pollSecret: start.body.pollSecret }
    })
    expect(rejected.body.status).toBe('rejected')
    const snapshot = await harness.security.getManagementSnapshot()
    expect(snapshot.devices).toHaveLength(0)
    const nextInvite = await harness.security.ensureInvitation()
    expect(nextInvite.token).not.toBe(invite.token)
  })

  it('verifies ECDSA challenge-response and rejects forgeries and replay', async () => {
    const harness = await createHarness()
    const paired = await harness.pair()
    const state = await harness.request({ path: '/api/state', cookie: paired.cookie })
    expect(state.status).toBe(200)

    const attackerKeys = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )
    const challengeOne = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    const forgedSignature = await sign(attackerKeys.privateKey, challengeOne.body.challenge)
    const forged = await harness.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challengeOne.body.challengeId,
        deviceId: paired.deviceId,
        signature: forgedSignature
      }
    })
    expect(forged.status).toBe(401)
    const replayConsumed = await harness.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challengeOne.body.challengeId,
        deviceId: paired.deviceId,
        signature: await sign(paired.keyPair.privateKey, challengeOne.body.challenge)
      }
    })
    expect(replayConsumed.status).toBe(401)

    const challengeTwo = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    const oldSignature = await sign(paired.keyPair.privateKey, challengeOne.body.challenge)
    const wrongChallenge = await harness.request({
      method: 'POST',
      path: '/api/auth/verify',
      body: {
        challengeId: challengeTwo.body.challengeId,
        deviceId: paired.deviceId,
        signature: oldSignature
      }
    })
    expect(wrongChallenge.status).toBe(401)

    const challengeThree = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
    const wrongOriginSignature = await sign(
      paired.keyPair.privateKey,
      challengeThree.body.challenge
    )
    const wrongOrigin = await request(harness.port, {
      method: 'POST',
      path: '/api/auth/verify',
      host: 'outro.trycloudflare.com',
      body: {
        challengeId: challengeThree.body.challengeId,
        deviceId: paired.deviceId,
        signature: wrongOriginSignature
      }
    })
    expect(wrongOrigin.status).toBe(401)
    const unknownDevice = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: 'dispositivo-inexistente' }
    })
    expect(unknownDevice.status).toBe(401)
  })

  it('sets secure httpOnly cookies, rotates sessions and expires idle sessions', async () => {
    const harness = await createHarness({ sessionIdleTtlMs: 60_000 })
    const paired = await harness.pair()
    const rawCookie = paired.verify.headers['set-cookie']
    const cookieText = Array.isArray(rawCookie) ? rawCookie.join(';') : String(rawCookie)
    expect(cookieText).toContain('HttpOnly')
    expect(cookieText).toContain('SameSite=Strict')
    expect(cookieText).toContain('Secure')
    const refreshed = await harness.request({
      method: 'POST',
      path: '/api/auth/refresh',
      cookie: paired.cookie
    })
    expect(refreshed.status).toBe(200)
    const newCookie = readCookie(refreshed)
    expect(newCookie).not.toBe(paired.cookie)
    expect((await harness.request({ path: '/api/state', cookie: paired.cookie })).status).toBe(401)
    expect((await harness.request({ path: '/api/state', cookie: newCookie })).status).toBe(200)
    harness.advance(61_000)
    expect((await harness.request({ path: '/api/state', cookie: newCookie })).status).toBe(401)
    const challenge = await harness.request({
      method: 'POST',
      path: '/api/auth/challenge',
      body: { deviceId: paired.deviceId }
    })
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
  })

  it('enforces separate read, send and action permissions and input validation', async () => {
    const harness = await createHarness()
    const paired = await harness.pair()
    await harness.security.setDevicePermissions(paired.deviceId, ['chats:read'])
    expect((await harness.request({ path: '/api/state', cookie: paired.cookie })).status).toBe(200)
    expect(
      (await harness.request({ path: '/api/chats/chat1/transcript', cookie: paired.cookie })).status
    ).toBe(200)
    const deniedMessage = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/message',
      cookie: paired.cookie,
      body: { text: 'nao pode' }
    })
    expect(deniedMessage.status).toBe(403)
    expect(deniedMessage.body.error.code).toBe('permission_denied')
    const deniedPrompt = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/prompt',
      cookie: paired.cookie,
      body: { promptId: 'p', action: 'approval', optionId: 'o' }
    })
    expect(deniedPrompt.status).toBe(403)
    expect(harness.calls).toEqual([])

    await harness.security.setDevicePermissions(paired.deviceId, ['chats:send'])
    expect((await harness.request({ path: '/api/state', cookie: paired.cookie })).status).toBe(403)
    const sent = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/message',
      cookie: paired.cookie,
      body: { text: 'oi' }
    })
    expect(sent.status).toBe(200)
    expect(harness.calls).toEqual([['message', 'chat1', 'oi']])
    const deniedInterrupt = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/interrupt',
      cookie: paired.cookie,
      body: {}
    })
    expect(deniedInterrupt.status).toBe(403)

    await harness.security.setDevicePermissions(paired.deviceId, ['chats:actions'])
    const interrupted = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/interrupt',
      cookie: paired.cookie,
      body: {}
    })
    expect(interrupted.status).toBe(200)
    const badHandle = await harness.request({
      path: '/api/chats/..%2fetc/transcript',
      cookie: paired.cookie
    })
    expect(badHandle.status).toBe(400)
    await harness.security.setDevicePermissions(paired.deviceId, [
      'chats:read',
      'chats:send',
      'chats:actions'
    ])
    const badType = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/message',
      cookie: paired.cookie,
      headers: { 'Content-Type': 'text/plain' }
    })
    expect([400, 415]).toContain(badType.status)
    const arrayBody = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/message',
      cookie: paired.cookie,
      body: ['invalido']
    })
    expect([400, 413]).toContain(arrayBody.status)
    const csrfMissing = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/interrupt',
      cookie: paired.cookie,
      customHeader: false,
      body: {}
    })
    expect(csrfMissing.status).toBe(403)
    const csrfWrongOrigin = await harness.request({
      method: 'POST',
      path: '/api/chats/chat1/interrupt',
      cookie: paired.cookie,
      origin: 'https://malicioso.example',
      body: {}
    })
    expect(csrfWrongOrigin.status).toBe(403)
    const crossSite = await harness.request({
      path: '/api/state',
      cookie: paired.cookie,
      headers: { 'Sec-Fetch-Site': 'cross-site' }
    })
    expect(crossSite.status).toBe(403)
  })

  it('limits devices, validates settings and rejects remote management', async () => {
    const harness = await createHarness()
    const first = await harness.pair()
    expect(await harness.security.ensureInvitation()).toBeNull()
    const panel = await harness.web.buildPanelInfo()
    expect(panel.links.public).toBeNull()
    expect(panel.qrDataUrl).toBeNull()
    expect(panel.security.deviceCount).toBe(1)
    expect(panel.security.maxDevices).toBe(1)
    expect(
      (
        await harness.request({
          method: 'POST',
          path: '/api/auth/challenge',
          body: { deviceId: first.deviceId }
        })
      ).status
    ).toBe(200)
    const snapshot = await harness.security.updateSettings({ maxDevices: 2 })
    expect(snapshot.maxDevices).toBe(2)
    const second = await harness.pair('Segundo celular')
    expect(second.deviceId).not.toBe(first.deviceId)
    await expect(harness.security.updateSettings({ maxDevices: 1 })).rejects.toMatchObject({
      code: 'device_limit_below_current'
    })
    await expect(harness.security.updateSettings({ maxDevices: 0 })).rejects.toMatchObject({
      code: 'invalid_device_limit'
    })
    await expect(
      harness.security.updateSettings({ authorizedEmail: 'email-invalido' })
    ).rejects.toMatchObject({ code: 'invalid_email' })
    const updated = await harness.security.updateSettings({
      authorizedEmail: 'Dono@Example.com'
    })
    expect(updated.authorizedEmail).toBe('dono@example.com')
    expect(await harness.security.ensureInvitation()).toBeNull()
    const remoteSettings = await harness.request({
      method: 'POST',
      path: '/api/painel/settings',
      cookie: first.cookie,
      body: { authorizedEmail: 'atacante@example.com' }
    })
    expect(remoteSettings.status).toBe(403)
  })
})
