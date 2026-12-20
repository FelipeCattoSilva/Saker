import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isTrustedUIRenderer } from '../ipc/ui'
import {
  getSakerMobileStatus,
  rotateSakerMobileToken,
  startSakerMobile,
  stopSakerMobile
} from './saker-mobile-controller'

const CHANNELS = [
  'saker-mobile:status',
  'saker-mobile:start',
  'saker-mobile:stop',
  'saker-mobile:rotate-token'
]

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Saker Mobile is only available to the main window.')
  }
}

export function registerSakerMobileHandlers(): void {
  for (const channel of CHANNELS) {
    ipcMain.removeHandler(channel)
  }
  ipcMain.handle('saker-mobile:status', (event) => {
    assertTrustedSender(event)
    return getSakerMobileStatus()
  })
  ipcMain.handle('saker-mobile:start', (event) => {
    assertTrustedSender(event)
    return startSakerMobile()
  })
  ipcMain.handle('saker-mobile:stop', (event) => {
    assertTrustedSender(event)
    return stopSakerMobile()
  })
  ipcMain.handle('saker-mobile:rotate-token', (event) => {
    assertTrustedSender(event)
    return rotateSakerMobileToken()
  })
  app.on('before-quit', () => {
    void stopSakerMobile()
  })
}
