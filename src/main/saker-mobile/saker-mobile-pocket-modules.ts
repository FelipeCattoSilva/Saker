import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app } from 'electron'
import type { SakerMobileState, SakerMobileStatus } from '../../shared/saker-mobile'

export type PocketServerOptions = {
  port: number
  portExplicit: boolean
  host: string
  lan: boolean
  tunnel: boolean
}

export type PocketConfigModule = {
  loadToken: (options?: { rotate?: boolean }) => string
  parseArgs: (argv: string[]) => PocketServerOptions
}

export type PocketPanelInfo = {
  startedAt?: unknown
  links?: { public?: unknown; local?: unknown; lan?: unknown }
  primaryUrl?: unknown
  qrDataUrl?: unknown
  localPanelUrl?: unknown
  tunnel?: { enabled?: unknown; state?: unknown; error?: unknown; attempt?: unknown; url?: unknown }
  saker?: {
    connected?: unknown
    error?: unknown
    sessionCount?: unknown
    projectCount?: unknown
  }
}

export type PocketWebServer = {
  listen: () => Promise<number>
  close: () => Promise<void>
  buildPanelInfo: () => Promise<PocketPanelInfo>
  readonly port: number
}

type PocketWebServerModule = {
  createWebServer: (args: {
    stateService: unknown
    chatActions: unknown
    token: string
    options: PocketServerOptions
    getTunnel: () => PocketTunnel | null
    log: (message: string) => void
    startedAt: number
  }) => PocketWebServer
}

export type PocketRuntime = {
  call: (...args: unknown[]) => Promise<unknown>
  close: () => void
  dropConnection?: () => void
}

type PocketRuntimeClientModule = {
  SakerRuntimeClient: new (options?: { log?: (message: string) => void }) => PocketRuntime
}

type PocketStateServiceModule = {
  SakerStateService: new (
    runtime: PocketRuntime,
    options?: { log?: (message: string) => void }
  ) => unknown
}

type PocketChatActionsModule = {
  SakerChatActions: new (stateService: unknown, runtime: PocketRuntime) => unknown
}

export type PocketTunnel = {
  status: {
    enabled?: boolean
    state?: string
    error?: string | null
    attempt?: number
    url?: string | null
  }
  start: () => Promise<void>
  stop: () => Promise<void>
}

type PocketTunnelModule = {
  QuickTunnel: new (options: { port: number; log?: (message: string) => void }) => PocketTunnel
}

export type SakerPocketModules = {
  config: PocketConfigModule
  webModule: PocketWebServerModule
  runtimeModule: PocketRuntimeClientModule
  stateModule: PocketStateServiceModule
  actionsModule: PocketChatActionsModule
  tunnelModule: PocketTunnelModule
}

export function emptySakerMobileStatus(
  state: SakerMobileState,
  error: string | null = null
): SakerMobileStatus {
  return {
    state,
    error,
    tunnel: {
      enabled: false,
      state: state === 'starting' ? 'starting' : 'stopped',
      error: null,
      attempt: 0,
      url: null
    },
    saker: { connected: false, error: null, sessionCount: 0, projectCount: 0 },
    links: { public: null, local: null, lan: [] },
    primaryUrl: null,
    qrDataUrl: null,
    localPanelUrl: null,
    startedAt: null
  }
}

export function mapSakerMobilePanelInfo(
  info: PocketPanelInfo,
  startedAtFallback: number | null
): SakerMobileStatus {
  const publicLink = typeof info.links?.public === 'string' ? info.links.public : null
  const localLink = typeof info.links?.local === 'string' ? info.links.local : null
  const lanLinks = Array.isArray(info.links?.lan)
    ? info.links.lan.filter((entry): entry is string => typeof entry === 'string')
    : []
  return {
    state: 'running',
    error: null,
    tunnel: {
      enabled: info.tunnel?.enabled === true,
      state: typeof info.tunnel?.state === 'string' ? info.tunnel.state : 'starting',
      error: typeof info.tunnel?.error === 'string' ? info.tunnel.error : null,
      attempt: typeof info.tunnel?.attempt === 'number' ? info.tunnel.attempt : 0,
      url: typeof info.tunnel?.url === 'string' ? info.tunnel.url : null
    },
    saker: {
      connected: info.saker?.connected === true,
      error: typeof info.saker?.error === 'string' ? info.saker.error : null,
      sessionCount: typeof info.saker?.sessionCount === 'number' ? info.saker.sessionCount : 0,
      projectCount: typeof info.saker?.projectCount === 'number' ? info.saker.projectCount : 0
    },
    links: { public: publicLink, local: localLink, lan: lanLinks },
    primaryUrl: typeof info.primaryUrl === 'string' ? info.primaryUrl : null,
    qrDataUrl: typeof info.qrDataUrl === 'string' ? info.qrDataUrl : null,
    localPanelUrl: typeof info.localPanelUrl === 'string' ? info.localPanelUrl : null,
    startedAt: typeof info.startedAt === 'number' ? info.startedAt : startedAtFallback
  }
}

export function sakerMobileErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function hasPocketServer(root: string): Promise<boolean> {
  try {
    await access(join(root, 'lib', 'web-server.mjs'))
    return true
  } catch {
    return false
  }
}

export async function resolveSakerPocketRoot(): Promise<string> {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'saker-pocket'), join(app.getAppPath(), 'saker-pocket')]
    : [join(app.getAppPath(), 'saker-pocket'), join(process.cwd(), 'saker-pocket')]
  for (const root of candidates) {
    if (await hasPocketServer(root)) {
      return root
    }
  }
  return candidates[0]
}

function isLoadedPocketModule<T>(value: unknown): value is T {
  return typeof value === 'object' && value !== null
}

async function loadPocketModule<T>(root: string, relativePath: string): Promise<T> {
  const url = pathToFileURL(join(root, relativePath)).href
  const loaded: unknown = await import(/* @vite-ignore */ url)
  if (!isLoadedPocketModule<T>(loaded)) {
    throw new Error(`Módulo do Saker Mobile inválido: ${relativePath}`)
  }
  return loaded
}

export async function loadSakerPocketModules(root: string): Promise<SakerPocketModules> {
  const [config, webModule, runtimeModule, stateModule, actionsModule, tunnelModule] =
    await Promise.all([
      loadPocketModule<PocketConfigModule>(root, 'lib/config.mjs'),
      loadPocketModule<PocketWebServerModule>(root, 'lib/web-server.mjs'),
      loadPocketModule<PocketRuntimeClientModule>(root, 'lib/runtime-client.mjs'),
      loadPocketModule<PocketStateServiceModule>(root, 'lib/state.mjs'),
      loadPocketModule<PocketChatActionsModule>(root, 'lib/chat-actions.mjs'),
      loadPocketModule<PocketTunnelModule>(root, 'lib/tunnel.mjs')
    ])
  return { config, webModule, runtimeModule, stateModule, actionsModule, tunnelModule }
}
