import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import type {
  SakerMobilePermission,
  SakerMobileSecuritySettingsPatch,
  SakerMobileSecuritySnapshot,
  SakerMobileState,
  SakerMobileStatus
} from '../../shared/saker-mobile'
import {
  emptySakerMobileStatus,
  loadSakerPocketModules,
  mapSakerMobilePanelInfo,
  resolveSakerPocketRoot,
  sakerMobileErrorMessage,
  type PocketRemoteSecurity,
  type PocketRuntime,
  type PocketTunnel,
  type PocketWebServer,
  type SakerPocketModules
} from './saker-mobile-pocket-modules'

class SakerMobileController {
  private state: SakerMobileState = 'stopped'
  private error: string | null = null
  private web: PocketWebServer | null = null
  private tunnel: PocketTunnel | null = null
  private runtime: PocketRuntime | null = null
  private security: PocketRemoteSecurity | null = null
  private modulesPromise: Promise<SakerPocketModules> | null = null
  private starting: Promise<SakerMobileStatus> | null = null
  private generation = 0
  private startedAt: number | null = null

  private async preparePocketEnvironment(): Promise<string> {
    const profileDir = app.getPath('userData')
    const baseDir = join(profileDir, 'saker-mobile')
    process.env.SAKER_POCKET_DATA_DIR = join(baseDir, 'dados')
    process.env.SAKER_POCKET_BIN_DIR = join(baseDir, 'bin')
    process.env.SAKER_POCKET_ACCESS_FILE = join(baseDir, 'ACESSO-ATUAL.txt')
    return resolveSakerPocketRoot()
  }

  private loadModules(): Promise<SakerPocketModules> {
    if (!this.modulesPromise) {
      this.modulesPromise = (async () => {
        const root = await this.preparePocketEnvironment()
        return await loadSakerPocketModules(root)
      })().catch((error) => {
        this.modulesPromise = null
        throw error
      })
    }
    return this.modulesPromise
  }

  private async ensureSecurity(): Promise<PocketRemoteSecurity> {
    if (this.security) {
      return this.security
    }
    const modules = await this.loadModules()
    let seal: ((value: string) => string) | null = null
    let unseal: ((value: string) => string) | null = null
    try {
      if (safeStorage.isEncryptionAvailable()) {
        seal = (value) => safeStorage.encryptString(value).toString('base64')
        unseal = (value) => safeStorage.decryptString(Buffer.from(value, 'base64'))
      }
    } catch {
      seal = null
      unseal = null
    }
    const security = new modules.securityModule.RemoteSecurity({
      seal,
      unseal,
      log: (message: string) => console.log(`[saker-mobile] ${message}`)
    })
    await security.whenReady()
    this.security = security
    return security
  }

  async getStatus(): Promise<SakerMobileStatus> {
    if (this.state !== 'running' || !this.web) {
      const status = emptySakerMobileStatus(this.state, this.error)
      try {
        const security = await this.ensureSecurity()
        const summary = security.getPublicSummary()
        return { ...status, security: summary }
      } catch {
        return status
      }
    }
    try {
      const info = await this.web.buildPanelInfo()
      return mapSakerMobilePanelInfo(info, this.startedAt)
    } catch (error) {
      return emptySakerMobileStatus('error', sakerMobileErrorMessage(error))
    }
  }

  async getSecuritySnapshot(): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.getManagementSnapshot()
  }

  async updateSecuritySettings(
    patch: SakerMobileSecuritySettingsPatch
  ): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    const previousEmail = security.getPublicSummary().authorizedEmail
    const snapshot = await security.updateSettings(patch)
    if (snapshot.authorizedEmail !== previousEmail) {
      const tunnel = this.tunnel
      if (tunnel) {
        await tunnel.stop().catch(() => undefined)
        void tunnel.start().catch(() => undefined)
      }
    }
    return snapshot
  }

  async approvePairing(requestId: string): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.approvePairing(requestId)
  }

  async rejectPairing(requestId: string): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.rejectPairing(requestId)
  }

  async revokeDevice(deviceId: string): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.revokeDevice(deviceId)
  }

  async setDevicePermissions(
    deviceId: string,
    permissions: SakerMobilePermission[]
  ): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.setDevicePermissions(deviceId, permissions)
  }

  async revokeAllSessions(): Promise<SakerMobileSecuritySnapshot> {
    const security = await this.ensureSecurity()
    return security.revokeAllSessions()
  }

  startSakerMobile(): Promise<SakerMobileStatus> {
    if (this.state === 'running' && this.web) {
      return this.getStatus()
    }
    if (this.starting) {
      return this.starting
    }
    const generation = ++this.generation
    this.starting = this.startInternal(generation).finally(() => {
      if (this.generation === generation) {
        this.starting = null
      }
    })
    return this.starting
  }

  private async startInternal(generation: number): Promise<SakerMobileStatus> {
    this.state = 'starting'
    this.error = null
    let localWeb: PocketWebServer | null = null
    let localTunnel: PocketTunnel | null = null
    let localRuntime: PocketRuntime | null = null
    try {
      const modules = await this.loadModules()
      const security = await this.ensureSecurity()
      if (generation !== this.generation) {
        return await this.getStatus()
      }
      const log = (message: string): void => {
        console.log(`[saker-mobile] ${message}`)
      }
      const options = modules.config.parseArgs([])
      localRuntime = new modules.runtimeModule.SakerRuntimeClient({ log })
      const stateService = new modules.stateModule.SakerStateService(localRuntime, { log })
      const chatActions = new modules.actionsModule.SakerChatActions(stateService, localRuntime)
      const startedAt = Date.now()
      const web = modules.webModule.createWebServer({
        stateService,
        chatActions,
        security,
        options,
        getTunnel: () => localTunnel,
        log,
        startedAt
      })
      localWeb = web
      await web.listen()
      if (generation !== this.generation) {
        await web.close().catch(() => undefined)
        localRuntime.close()
        return await this.getStatus()
      }
      localTunnel = new modules.tunnelModule.QuickTunnel({
        port: web.port,
        log,
        getAllowedEmail: () => security.getPublicSummary().authorizedEmail
      })
      localTunnel.onChange(() => {
        void web.syncTunnelOrigin().catch(() => undefined)
      })
      this.web = web
      this.tunnel = localTunnel
      this.runtime = localRuntime
      this.startedAt = startedAt
      this.state = 'running'
      this.error = null
      void localTunnel.start()
      return await this.getStatus()
    } catch (error) {
      if (localTunnel) {
        await localTunnel.stop().catch(() => undefined)
      }
      if (localWeb) {
        await localWeb.close().catch(() => undefined)
      }
      localRuntime?.close()
      if (generation === this.generation) {
        this.web = null
        this.tunnel = null
        this.runtime = null
        this.startedAt = null
        this.state = 'error'
        this.error = sakerMobileErrorMessage(error)
      }
      return this.getStatus()
    }
  }

  stopSakerMobile(): Promise<SakerMobileStatus> {
    this.generation += 1
    const tunnel = this.tunnel
    const web = this.web
    const runtime = this.runtime
    const starting = this.starting
    const security = this.security
    this.tunnel = null
    this.web = null
    this.runtime = null
    this.startedAt = null
    this.state = 'stopped'
    this.error = null
    runtime?.close()
    const stopping = Promise.allSettled([
      tunnel ? tunnel.stop() : Promise.resolve(),
      web ? web.close() : Promise.resolve(),
      starting ?? Promise.resolve(),
      security ? security.revokeAllSessions().catch(() => undefined) : Promise.resolve()
    ])
    return stopping.then(() => this.getStatus())
  }

  async rotateSakerMobileLink(): Promise<SakerMobileStatus> {
    const security = await this.ensureSecurity()
    await security.rotatePairingInvitation()
    return this.getStatus()
  }

  rotateSakerMobileToken(): Promise<SakerMobileStatus> {
    return this.rotateSakerMobileLink()
  }

  async emergencyLockSakerMobile(): Promise<SakerMobileStatus> {
    const security = await this.ensureSecurity()
    await security.emergencyLock()
    if (this.state !== 'stopped' || this.web || this.tunnel) {
      return this.stopSakerMobile()
    }
    return this.getStatus()
  }
}

const controller = new SakerMobileController()

export const getSakerMobileStatus = (): Promise<SakerMobileStatus> => controller.getStatus()
export const startSakerMobile = (): Promise<SakerMobileStatus> => controller.startSakerMobile()
export const stopSakerMobile = (): Promise<SakerMobileStatus> => controller.stopSakerMobile()
export const rotateSakerMobileToken = (): Promise<SakerMobileStatus> =>
  controller.rotateSakerMobileToken()
export const getSakerMobileSecuritySnapshot = (): Promise<SakerMobileSecuritySnapshot> =>
  controller.getSecuritySnapshot()
export const updateSakerMobileSecuritySettings = (
  patch: SakerMobileSecuritySettingsPatch
): Promise<SakerMobileSecuritySnapshot> => controller.updateSecuritySettings(patch)
export const approveSakerMobilePairing = (
  requestId: string
): Promise<SakerMobileSecuritySnapshot> => controller.approvePairing(requestId)
export const rejectSakerMobilePairing = (requestId: string): Promise<SakerMobileSecuritySnapshot> =>
  controller.rejectPairing(requestId)
export const revokeSakerMobileDevice = (deviceId: string): Promise<SakerMobileSecuritySnapshot> =>
  controller.revokeDevice(deviceId)
export const setSakerMobileDevicePermissions = (
  deviceId: string,
  permissions: SakerMobilePermission[]
): Promise<SakerMobileSecuritySnapshot> => controller.setDevicePermissions(deviceId, permissions)
export const revokeAllSakerMobileSessions = (): Promise<SakerMobileSecuritySnapshot> =>
  controller.revokeAllSessions()
export const emergencyLockSakerMobile = (): Promise<SakerMobileStatus> =>
  controller.emergencyLockSakerMobile()
