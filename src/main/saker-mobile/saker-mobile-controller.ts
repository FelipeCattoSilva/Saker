import { join } from 'node:path'
import { app } from 'electron'
import type { SakerMobileState, SakerMobileStatus } from '../../shared/saker-mobile'
import {
  emptySakerMobileStatus,
  loadSakerPocketModules,
  mapSakerMobilePanelInfo,
  resolveSakerPocketRoot,
  sakerMobileErrorMessage,
  type PocketRuntime,
  type PocketTunnel,
  type PocketWebServer
} from './saker-mobile-pocket-modules'

class SakerMobileController {
  private state: SakerMobileState = 'stopped'
  private error: string | null = null
  private web: PocketWebServer | null = null
  private tunnel: PocketTunnel | null = null
  private runtime: PocketRuntime | null = null
  private starting: Promise<SakerMobileStatus> | null = null
  private generation = 0
  private rotateNextToken = false
  private startedAt: number | null = null

  private async preparePocketEnvironment(): Promise<string> {
    const profileDir = app.getPath('userData')
    const baseDir = join(profileDir, 'saker-mobile')
    process.env.SAKER_POCKET_DATA_DIR = join(baseDir, 'dados')
    process.env.SAKER_POCKET_BIN_DIR = join(baseDir, 'bin')
    process.env.SAKER_POCKET_ACCESS_FILE = join(baseDir, 'ACESSO-ATUAL.txt')
    return resolveSakerPocketRoot()
  }

  async getStatus(): Promise<SakerMobileStatus> {
    if (this.state !== 'running' || !this.web) {
      return emptySakerMobileStatus(this.state, this.error)
    }
    try {
      const info = await this.web.buildPanelInfo()
      return mapSakerMobilePanelInfo(info, this.startedAt)
    } catch (error) {
      return emptySakerMobileStatus('error', sakerMobileErrorMessage(error))
    }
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
      const root = await this.preparePocketEnvironment()
      if (generation !== this.generation) {
        return await this.getStatus()
      }
      const modules = await loadSakerPocketModules(root)
      if (generation !== this.generation) {
        return await this.getStatus()
      }
      const log = (message: string): void => {
        console.log(`[saker-mobile] ${message}`)
      }
      const token = modules.config.loadToken({ rotate: this.rotateNextToken })
      this.rotateNextToken = false
      const options = modules.config.parseArgs([])
      localRuntime = new modules.runtimeModule.SakerRuntimeClient({ log })
      const stateService = new modules.stateModule.SakerStateService(localRuntime, { log })
      const chatActions = new modules.actionsModule.SakerChatActions(stateService, localRuntime)
      const startedAt = Date.now()
      localWeb = modules.webModule.createWebServer({
        stateService,
        chatActions,
        token,
        options,
        getTunnel: () => localTunnel,
        log,
        startedAt
      })
      await localWeb.listen()
      if (generation !== this.generation) {
        await localWeb.close().catch(() => undefined)
        localRuntime.close()
        return await this.getStatus()
      }
      localTunnel = new modules.tunnelModule.QuickTunnel({ port: localWeb.port, log })
      this.web = localWeb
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
      starting ?? Promise.resolve()
    ])
    return stopping.then(() => this.getStatus())
  }

  async rotateSakerMobileToken(): Promise<SakerMobileStatus> {
    await this.stopSakerMobile()
    this.rotateNextToken = true
    return this.startSakerMobile()
  }
}

const controller = new SakerMobileController()

export function getSakerMobileStatus(): Promise<SakerMobileStatus> {
  return controller.getStatus()
}

export function startSakerMobile(): Promise<SakerMobileStatus> {
  return controller.startSakerMobile()
}

export function stopSakerMobile(): Promise<SakerMobileStatus> {
  return controller.stopSakerMobile()
}

export function rotateSakerMobileToken(): Promise<SakerMobileStatus> {
  return controller.rotateSakerMobileToken()
}
