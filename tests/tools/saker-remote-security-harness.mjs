import { expect } from 'vitest'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webcrypto } from 'node:crypto'
import { RemoteSecurity } from '../../saker-pocket/lib/remote-security.mjs'
import { createWebServer } from '../../saker-pocket/lib/web-server.mjs'

export const PUBLIC_HOST = 'origin-a.trycloudflare.com'
const harnesses = []

export function sign(privateKey, text) {
  return webcrypto.subtle
    .sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(text))
    .then((buffer) => Buffer.from(buffer).toString('base64url'))
}

export function readCookie(response) {
  const header = response.headers['set-cookie']
  const raw = Array.isArray(header) ? header[0] : header
  return raw ? String(raw).split(';')[0] : ''
}

export function request(port, options = {}) {
  const {
    method = 'GET',
    path = '/',
    body,
    host = PUBLIC_HOST,
    https = true,
    cookie,
    customHeader = true,
    origin,
    headers = {}
  } = options
  const scheme = https ? 'https' : 'http'
  const originValue = origin ?? `${scheme}://${host}`
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body))
  const requestHeaders = {
    Host: host,
    Accept: 'application/json',
    ...(https ? { 'X-Forwarded-Proto': 'https' } : {}),
    ...(customHeader ? { 'X-Saker-Request': '1' } : {}),
    ...(method !== 'GET' && method !== 'HEAD' ? { Origin: originValue } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
    ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
    ...headers
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path, headers: requestHeaders },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          text += chunk
        })
        res.on('end', () => {
          let json = null
          try {
            json = JSON.parse(text)
          } catch {
            json = null
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json, text })
        })
      }
    )
    req.on('error', reject)
    if (payload) {
      req.write(payload)
    }
    req.end()
  })
}

function createTunnel(host = PUBLIC_HOST) {
  return {
    status: {
      enabled: true,
      state: 'running',
      url: `https://${host}`,
      error: null,
      attempt: 0,
      protected: true
    },
    async start() {},
    async stop() {},
    onChange() {
      return () => undefined
    }
  }
}

export async function createHarness(overrides = {}) {
  const ownsDir = !overrides.dir
  const dir = overrides.dir ?? (await mkdtemp(join(tmpdir(), 'saker-security-')))
  const file = overrides.file ?? join(dir, 'security.json')
  let clock = overrides.startTime ?? 1_800_000_000_000
  const now = () => clock
  const security = new RemoteSecurity({
    file,
    now,
    seal: overrides.seal,
    unseal: overrides.unseal,
    inviteTtlMs: overrides.inviteTtlMs,
    pairingRequestTtlMs: overrides.pairingRequestTtlMs,
    challengeTtlMs: overrides.challengeTtlMs,
    sessionTtlMs: overrides.sessionTtlMs,
    sessionIdleTtlMs: overrides.sessionIdleTtlMs
  })
  await security.whenReady()
  const host = overrides.host ?? PUBLIC_HOST
  const tunnel = createTunnel(host)
  const calls = []
  const stateService = {
    async getState() {
      return {
        connected: true,
        error: null,
        generatedAt: now(),
        projectCount: 1,
        sessionCount: 1,
        projects: [{ id: 'p1', sessions: [{ handle: 'chat1' }] }]
      }
    },
    async getScreen(handle) {
      return { handle, status: 'running', source: 'screen', lines: [`private-screen-${handle}`] }
    },
    async getTranscript(handle) {
      return {
        handle,
        available: true,
        reason: null,
        messages: [{ id: 'm1', role: 'user', text: 'private-transcript' }],
        hasMore: false,
        beforeOffset: null,
        pending: false,
        hiddenCount: 0,
        updatedAt: now()
      }
    },
    hideTranscriptMessage(handle, messageId) {
      calls.push(['hide', handle, messageId])
      return { handle, messageId, alreadyHidden: false, count: 1 }
    }
  }
  const chatActions = {
    async sendMessage(handle, text) {
      calls.push(['message', handle, text])
      return { accepted: true }
    },
    async interrupt(handle) {
      calls.push(['interrupt', handle])
      return { accepted: true }
    },
    async submitPending(handle) {
      calls.push(['submit', handle])
      return { accepted: true }
    },
    async respondToPrompt(handle, payload) {
      calls.push(['prompt', handle, payload])
      return { accepted: true }
    },
    async attachImage(handle) {
      calls.push(['image', handle])
      return { accepted: true, fileName: 'foto.png', bytes: 10, attachmentId: 'att-1' }
    },
    async syncPendingAttachments(handle, ids) {
      calls.push(['attachments', handle, ids])
      return { accepted: true, remaining: [] }
    }
  }
  const options = { port: 0, portExplicit: true, host: '127.0.0.1', lan: false, tunnel: true }
  const web = createWebServer({
    stateService,
    chatActions,
    security,
    options,
    getTunnel: () => tunnel,
    log: () => {},
    startedAt: now()
  })
  const port = await web.listen()
  await web.syncTunnelOrigin()
  let closed = false
  const harness = {
    dir,
    file,
    security,
    tunnel,
    web,
    port,
    host,
    calls,
    stateService,
    chatActions,
    get clock() {
      return clock
    },
    advance(ms) {
      clock += ms
    },
    request: (requestOptions = {}) => request(port, { host: harness.host, ...requestOptions }),
    async pair(deviceName = 'Celular de teste', approve = true) {
      const invite = await security.ensureInvitation()
      if (!invite) {
        throw new Error('Nenhum convite disponível.')
      }
      const keyPair = await webcrypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['sign', 'verify']
      )
      const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey)
      const start = await harness.request({
        method: 'POST',
        path: '/api/pair/start',
        body: { invite: invite.token, publicKeyJwk, deviceName }
      })
      expect(start.status).toBe(200)
      if (approve) {
        await security.approvePairing(start.body.requestId)
      }
      const status = await harness.request({
        method: 'POST',
        path: '/api/pair/status',
        body: { requestId: start.body.requestId, pollSecret: start.body.pollSecret }
      })
      expect(status.status).toBe(200)
      expect(status.body.status).toBe('approved')
      const challenge = await harness.request({
        method: 'POST',
        path: '/api/auth/challenge',
        body: { deviceId: status.body.deviceId }
      })
      expect(challenge.status).toBe(200)
      const signature = await sign(keyPair.privateKey, challenge.body.challenge)
      const verify = await harness.request({
        method: 'POST',
        path: '/api/auth/verify',
        body: {
          challengeId: challenge.body.challengeId,
          deviceId: status.body.deviceId,
          signature
        }
      })
      expect(verify.status).toBe(200)
      return {
        deviceId: status.body.deviceId,
        keyPair,
        publicKeyJwk,
        cookie: readCookie(verify),
        start: start.body,
        challenge: challenge.body,
        verify
      }
    },
    setTunnelHost(nextHost) {
      harness.host = nextHost
      tunnel.status.url = `https://${nextHost}`
    },
    async close() {
      if (closed) {
        return
      }
      closed = true
      await web.close()
    },
    async cleanup() {
      await harness.close()
      if (ownsDir) {
        await rm(dir, { recursive: true, force: true })
      }
    }
  }
  harnesses.push(harness)
  return harness
}

export async function cleanupHarnesses() {
  while (harnesses.length > 0) {
    const harness = harnesses.pop()
    await harness.cleanup()
  }
}
