import { ipcRenderer } from 'electron'
import type { SakerMobileApi } from './saker-mobile-api'

export const sakerMobileApi: SakerMobileApi = {
  getStatus: () => ipcRenderer.invoke('saker-mobile:status'),
  start: () => ipcRenderer.invoke('saker-mobile:start'),
  stop: () => ipcRenderer.invoke('saker-mobile:stop'),
  rotateToken: () => ipcRenderer.invoke('saker-mobile:rotate-token')
}
