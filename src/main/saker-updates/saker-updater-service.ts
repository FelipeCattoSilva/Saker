import { rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawnDetachedWithoutInheritance } from '@orca/process-host/isolated-detached-spawn'
import type { UpdateStatus } from '../../shared/updater/update-status-types'
import {
  SAKER_RELEASES_API_URL,
  buildWindowsUpdateScript,
  errorMessage,
  fileExists,
  sakerApiHeaders,
  selectLatestSakerRelease,
  sha256File,
  updateErrorStatus,
  type AvailableRelease,
  type SelectedSakerRelease,
  type StagedRelease
} from './saker-release-selection'
import { downloadReleaseInstaller, readRemoteChecksum } from './saker-updater-download'
import { parseSakerReleasesAtom, SAKER_RELEASES_ATOM_URL } from './saker-release-atom'

const API_TIMEOUT_MS = 15_000

export type SakerUpdaterDependencies = {
  currentVersion: () => string
  isPackaged: () => boolean
  platform: NodeJS.Platform
  userDataPath: () => string
  fetch: (input: string, init?: RequestInit) => Promise<Response>
  sendStatus: (status: UpdateStatus) => void
  quit: () => void
  log: (message: string) => void
}

export class SakerGitHubUpdater {
  private status: UpdateStatus = { state: 'idle' }
  private available: AvailableRelease | null = null
  private staged: StagedRelease | null = null
  private checkInFlight: Promise<void> | null = null
  private downloadInFlight: Promise<void> | null = null
  private installing = false

  constructor(private readonly deps: SakerUpdaterDependencies) {}

  getStatus(): UpdateStatus {
    return this.status
  }

  private emit(status: UpdateStatus): void {
    this.status = status
    this.deps.sendStatus(status)
  }

  private updateDir(version: string): string {
    return join(this.deps.userDataPath(), 'saker-updates', version)
  }

  private installerPath(version: string, installerName: string): string {
    return join(this.updateDir(version), installerName)
  }

  private async releaseFromApi(): Promise<SelectedSakerRelease | null> {
    const response = await this.deps.fetch(SAKER_RELEASES_API_URL, {
      headers: sakerApiHeaders(this.deps.currentVersion()),
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(
        `Não consegui consultar as releases do Saker no GitHub (HTTP ${response.status}).`
      )
    }
    const payload: unknown = await response.json()
    if (!Array.isArray(payload)) {
      throw new Error('O GitHub devolveu uma lista de releases inválida.')
    }
    const releases: readonly unknown[] = payload
    return selectLatestSakerRelease(releases, this.deps.currentVersion())
  }

  private async releaseFromAtom(): Promise<SelectedSakerRelease | null> {
    const headers = sakerApiHeaders(this.deps.currentVersion())
    delete headers.Accept
    const response = await this.deps.fetch(SAKER_RELEASES_ATOM_URL, {
      headers,
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(
        `Não consegui consultar as releases do Saker no GitHub (HTTP ${response.status}).`
      )
    }
    return selectLatestSakerRelease(
      parseSakerReleasesAtom(await response.text()),
      this.deps.currentVersion()
    )
  }

  private async releaseFromGitHub(): Promise<SelectedSakerRelease | null> {
    try {
      return await this.releaseFromApi()
    } catch (error) {
      this.deps.log(`API do GitHub indisponível (${errorMessage(error)}); usando feed Atom.`)
      return await this.releaseFromAtom()
    }
  }

  private availableFromSelection(selected: SelectedSakerRelease): AvailableRelease {
    return {
      version: selected.version,
      releaseUrl: selected.release.html_url,
      title: selected.release.name?.trim() || `Saker ${selected.version}`,
      description: selected.release.body?.trim() || '',
      installerName: selected.installer.name,
      installerUrl: selected.installer.browser_download_url,
      installerSize: selected.installer.size ?? 0,
      checksumUrl: selected.checksum.browser_download_url
    }
  }

  private async checkExistingStaged(available: AvailableRelease): Promise<StagedRelease | null> {
    const installerPath = this.installerPath(available.version, available.installerName)
    if (!(await fileExists(installerPath))) {
      return null
    }
    try {
      const headers = sakerApiHeaders(this.deps.currentVersion())
      const expected = await readRemoteChecksum({
        fetch: this.deps.fetch,
        headers,
        url: available.checksumUrl
      })
      if ((await sha256File(installerPath)) === expected) {
        return { version: available.version, releaseUrl: available.releaseUrl, installerPath }
      }
      await rm(installerPath, { force: true })
    } catch {
      // Re-download later when verification is not possible.
    }
    return null
  }

  check({
    userInitiated = false,
    autoDownload = false
  }: { userInitiated?: boolean; autoDownload?: boolean } = {}): Promise<void> {
    if (this.status.state === 'downloading' || this.status.state === 'downloaded') {
      return Promise.resolve()
    }
    if (this.checkInFlight) {
      return this.checkInFlight
    }
    this.checkInFlight = this.checkInternal(userInitiated, autoDownload).finally(() => {
      this.checkInFlight = null
    })
    return this.checkInFlight
  }

  private async checkInternal(userInitiated: boolean, autoDownload: boolean): Promise<void> {
    if (this.deps.platform !== 'win32') {
      this.emit(
        updateErrorStatus(
          'Atualizações automáticas estão disponíveis apenas para Windows nesta versão.',
          { userInitiated, retryable: false }
        )
      )
      return
    }
    this.emit({ state: 'checking', userInitiated })
    try {
      const selected = await this.releaseFromGitHub()
      if (!selected) {
        this.available = null
        this.staged = null
        this.emit({ state: 'not-available', userInitiated })
        return
      }
      const available = this.availableFromSelection(selected)
      this.available = available
      const staged = await this.checkExistingStaged(available)
      if (staged) {
        this.staged = staged
        this.emit({
          state: 'downloaded',
          version: staged.version,
          releaseUrl: staged.releaseUrl
        })
        return
      }
      this.emit({
        state: 'available',
        version: available.version,
        releaseUrl: available.releaseUrl,
        changelog: {
          release: {
            title: available.title,
            description: available.description,
            releaseNotesUrl: available.releaseUrl
          },
          releasesBehind: 0
        }
      })
      if (autoDownload) {
        void this.download()
      }
    } catch (error) {
      const message = errorMessage(error)
      this.deps.log(`Falha ao verificar atualização: ${message}`)
      this.emit(updateErrorStatus(message, { userInitiated, retryable: true }))
    }
  }

  download(): Promise<void> {
    if (this.installing) {
      return Promise.resolve()
    }
    if (this.downloadInFlight) {
      return this.downloadInFlight
    }
    this.downloadInFlight = this.downloadFromCurrentState().finally(() => {
      this.downloadInFlight = null
    })
    return this.downloadInFlight
  }

  private async downloadFromCurrentState(): Promise<void> {
    if (this.staged && (await fileExists(this.staged.installerPath))) {
      this.emit({
        state: 'downloaded',
        version: this.staged.version,
        releaseUrl: this.staged.releaseUrl
      })
      return
    }
    if (!this.available) {
      return
    }
    if (this.status.state !== 'available' && this.status.state !== 'error') {
      return
    }
    await this.downloadInternal(this.available)
  }

  private async downloadInternal(available: AvailableRelease): Promise<void> {
    const version = available.version
    const installerPath = this.installerPath(version, available.installerName)
    this.emit({ state: 'downloading', percent: 0, version })
    try {
      const headers = sakerApiHeaders(this.deps.currentVersion())
      const expectedChecksum = await readRemoteChecksum({
        fetch: this.deps.fetch,
        headers,
        url: available.checksumUrl
      })
      await downloadReleaseInstaller({
        available,
        expectedChecksum,
        fetch: this.deps.fetch,
        headers,
        installerPath,
        onProgress: (percent) => this.emit({ state: 'downloading', percent, version })
      })
      this.staged = { version, releaseUrl: available.releaseUrl, installerPath }
      this.emit({ state: 'downloaded', version, releaseUrl: available.releaseUrl })
    } catch (error) {
      const message = errorMessage(error)
      this.deps.log(`Falha ao baixar atualização ${version}: ${message}`)
      this.emit(updateErrorStatus(message, { version, retryable: true }))
    }
  }

  async quitAndInstall(): Promise<void> {
    if (this.deps.platform !== 'win32') {
      throw new Error('A instalação automática está disponível apenas para Windows nesta versão.')
    }
    if (!this.staged || !(await fileExists(this.staged.installerPath))) {
      throw new Error('Nenhuma atualização baixada está pronta para instalar.')
    }
    if (!this.deps.isPackaged()) {
      throw new Error(
        'A instalação automática só funciona no Saker instalado. No modo de desenvolvimento, baixe o instalador pela release do GitHub.'
      )
    }
    if (this.installing) {
      return
    }
    const staged = this.staged
    const scriptPath = join(dirname(staged.installerPath), 'instalar-atualizacao.ps1')
    const script = buildWindowsUpdateScript({
      appPid: process.pid,
      installerPath: staged.installerPath,
      targetPath: process.execPath
    })
    await writeFile(scriptPath, `\uFEFF${script}`, 'utf8')
    const child = spawnDetachedWithoutInheritance({
      program: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        scriptPath
      ]
    })
    if (child.pid === undefined) {
      throw new Error('Não consegui iniciar o instalador da atualização.')
    }
    child.unref()
    this.installing = true
    this.emit({
      state: 'downloaded',
      version: staged.version,
      releaseUrl: staged.releaseUrl,
      installing: true
    })
    setTimeout(() => this.deps.quit(), 350)
  }
}
