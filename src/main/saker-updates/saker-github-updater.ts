import { app, ipcMain, net, type IpcMainInvokeEvent } from 'electron'
import { getTrustedUIRendererWebContents, isTrustedUIRenderer } from '../ipc/ui'
import type { UpdateCheckOptions } from '../../shared/updater/update-status-types'
import type { ReleaseChannel } from '../../shared/updater/release-channel'
import { SakerGitHubUpdater } from './saker-updater-service'

export {
  SAKER_RELEASES_REPO,
  buildWindowsUpdateScript,
  normalizeSakerReleaseTag,
  parseChecksumFile,
  selectLatestSakerRelease
} from './saker-release-selection'

const AUTO_CHECK_DELAY_MS = 12_000
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

let updaterService: SakerGitHubUpdater | null = null
let automaticChecksStarted = false

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Saker updates are only available to the main window.')
  }
}

export function getSakerGitHubUpdater(): SakerGitHubUpdater {
  if (!updaterService) {
    updaterService = new SakerGitHubUpdater({
      currentVersion: () => app.getVersion(),
      isPackaged: () => app.isPackaged,
      platform: process.platform,
      userDataPath: () => app.getPath('userData'),
      fetch: (input, init) => net.fetch(input, init),
      sendStatus: (status) => {
        const renderer = getTrustedUIRendererWebContents()
        if (renderer && !renderer.isDestroyed()) {
          renderer.send('updater:status', status)
        }
      },
      quit: () => app.quit(),
      log: (message) => console.log(`[saker-updater] ${message}`)
    })
  }
  return updaterService
}

export function registerSakerUpdaterHandlers(): void {
  const service = getSakerGitHubUpdater()
  const channels = [
    'updater:getStatus',
    'updater:getVersion',
    'updater:check',
    'updater:download',
    'updater:quitAndInstall',
    'updater:dismissNudge',
    'updater:dismissAvailableUpdate',
    'updater:getLinuxPackageInstallInstructions',
    'updater:showLinuxPackage',
    'updater:listBuilds'
  ]
  for (const channel of channels) {
    ipcMain.removeHandler(channel)
  }
  ipcMain.handle('updater:getStatus', (event) => {
    assertTrustedSender(event)
    return service.getStatus()
  })
  ipcMain.handle('updater:getVersion', (event) => {
    assertTrustedSender(event)
    return app.getVersion()
  })
  ipcMain.handle('updater:check', (event, _options?: UpdateCheckOptions) => {
    assertTrustedSender(event)
    return service.check({ userInitiated: true, autoDownload: false })
  })
  ipcMain.handle('updater:download', (event) => {
    assertTrustedSender(event)
    return service.download()
  })
  ipcMain.handle('updater:quitAndInstall', (event) => {
    assertTrustedSender(event)
    return service.quitAndInstall()
  })
  ipcMain.handle('updater:dismissNudge', (event) => {
    assertTrustedSender(event)
  })
  ipcMain.handle('updater:dismissAvailableUpdate', (event) => {
    assertTrustedSender(event)
  })
  ipcMain.handle('updater:getLinuxPackageInstallInstructions', (event) => {
    assertTrustedSender(event)
    throw new Error('Linux package update recovery is not available for Saker on this platform.')
  })
  ipcMain.handle('updater:showLinuxPackage', (event) => {
    assertTrustedSender(event)
    throw new Error('Linux package update recovery is not available for Saker on this platform.')
  })
  ipcMain.handle('updater:listBuilds', (event, channel: ReleaseChannel) => {
    assertTrustedSender(event)
    return { ok: true, channel, builds: [] }
  })
  if (app.isPackaged && !automaticChecksStarted) {
    automaticChecksStarted = true
    const initialTimer = setTimeout(() => {
      if (service.getStatus().state === 'idle') {
        void service.check({ userInitiated: false, autoDownload: true })
      }
    }, AUTO_CHECK_DELAY_MS)
    initialTimer.unref?.()
    const scheduleNextCheck = (): void => {
      const timer = setTimeout(() => {
        const state = service.getStatus().state
        if (state === 'idle' || state === 'not-available' || state === 'error') {
          void service.check({ userInitiated: false, autoDownload: true })
        }
        scheduleNextCheck()
      }, AUTO_CHECK_INTERVAL_MS)
      timer.unref?.()
    }
    scheduleNextCheck()
  }
}
