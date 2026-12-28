import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isTrustedUIRenderer } from '../ipc/ui'
import type {
  SakerMobilePermission,
  SakerMobileSecuritySettingsPatch
} from '../../shared/saker-mobile'
import {
  approveSakerMobilePairing,
  emergencyLockSakerMobile,
  getSakerMobileSecuritySnapshot,
  getSakerMobileStatus,
  rejectSakerMobilePairing,
  revokeAllSakerMobileSessions,
  revokeSakerMobileDevice,
  rotateSakerMobileToken,
  setSakerMobileDevicePermissions,
  startSakerMobile,
  stopSakerMobile,
  updateSakerMobileSecuritySettings
} from './saker-mobile-controller'

const CHANNELS = [
  'saker-mobile:status',
  'saker-mobile:start',
  'saker-mobile:stop',
  'saker-mobile:rotate-token',
  'saker-mobile:security-status',
  'saker-mobile:update-security',
  'saker-mobile:approve-pairing',
  'saker-mobile:reject-pairing',
  'saker-mobile:revoke-device',
  'saker-mobile:set-device-permissions',
  'saker-mobile:revoke-all-sessions',
  'saker-mobile:emergency-lock'
]

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Saker Mobile is only available to the main window.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readSettingsPatch(value: unknown): SakerMobileSecuritySettingsPatch {
  if (!isRecord(value)) {
    return {}
  }
  const patch: SakerMobileSecuritySettingsPatch = {}
  if (typeof value.authorizedEmail === 'string') {
    patch.authorizedEmail = value.authorizedEmail
  }
  if (typeof value.maxDevices === 'number') {
    patch.maxDevices = value.maxDevices
  }
  return patch
}

function readString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value) {
    throw new Error(`${label} inválido.`)
  }
  return value
}

function isKnownPermission(value: unknown): value is SakerMobilePermission {
  return value === 'chats:read' || value === 'chats:send' || value === 'chats:actions'
}

function readPermissions(value: unknown): SakerMobilePermission[] {
  if (!Array.isArray(value) || !value.every(isKnownPermission)) {
    throw new Error('Permissões do dispositivo inválidas.')
  }
  return value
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
  ipcMain.handle('saker-mobile:security-status', (event) => {
    assertTrustedSender(event)
    return getSakerMobileSecuritySnapshot()
  })
  ipcMain.handle('saker-mobile:update-security', (event, patch: unknown) => {
    assertTrustedSender(event)
    return updateSakerMobileSecuritySettings(readSettingsPatch(patch))
  })
  ipcMain.handle('saker-mobile:approve-pairing', (event, requestId: unknown) => {
    assertTrustedSender(event)
    return approveSakerMobilePairing(readString(requestId, 'Pedido de pareamento'))
  })
  ipcMain.handle('saker-mobile:reject-pairing', (event, requestId: unknown) => {
    assertTrustedSender(event)
    return rejectSakerMobilePairing(readString(requestId, 'Pedido de pareamento'))
  })
  ipcMain.handle('saker-mobile:revoke-device', (event, deviceId: unknown) => {
    assertTrustedSender(event)
    return revokeSakerMobileDevice(readString(deviceId, 'Dispositivo'))
  })
  ipcMain.handle(
    'saker-mobile:set-device-permissions',
    (event, deviceId: unknown, permissions: unknown) => {
      assertTrustedSender(event)
      return setSakerMobileDevicePermissions(
        readString(deviceId, 'Dispositivo'),
        readPermissions(permissions)
      )
    }
  )
  ipcMain.handle('saker-mobile:revoke-all-sessions', (event) => {
    assertTrustedSender(event)
    return revokeAllSakerMobileSessions()
  })
  ipcMain.handle('saker-mobile:emergency-lock', (event) => {
    assertTrustedSender(event)
    return emergencyLockSakerMobile()
  })
  app.on('before-quit', () => {
    void stopSakerMobile()
  })
}
