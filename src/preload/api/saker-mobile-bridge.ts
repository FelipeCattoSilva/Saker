import { ipcRenderer } from 'electron'
import type { SakerMobileApi } from './saker-mobile-api'

export const sakerMobileApi: SakerMobileApi = {
  getStatus: () => ipcRenderer.invoke('saker-mobile:status'),
  start: () => ipcRenderer.invoke('saker-mobile:start'),
  stop: () => ipcRenderer.invoke('saker-mobile:stop'),
  rotateToken: () => ipcRenderer.invoke('saker-mobile:rotate-token'),
  getSecurity: () => ipcRenderer.invoke('saker-mobile:security-status'),
  updateSecurity: (patch) => ipcRenderer.invoke('saker-mobile:update-security', patch),
  approvePairing: (requestId) => ipcRenderer.invoke('saker-mobile:approve-pairing', requestId),
  rejectPairing: (requestId) => ipcRenderer.invoke('saker-mobile:reject-pairing', requestId),
  revokeDevice: (deviceId) => ipcRenderer.invoke('saker-mobile:revoke-device', deviceId),
  setDevicePermissions: (deviceId, permissions) =>
    ipcRenderer.invoke('saker-mobile:set-device-permissions', deviceId, permissions),
  revokeAllSessions: () => ipcRenderer.invoke('saker-mobile:revoke-all-sessions'),
  emergencyLock: () => ipcRenderer.invoke('saker-mobile:emergency-lock')
}
