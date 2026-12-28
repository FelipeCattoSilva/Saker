import type {
  SakerMobilePermission,
  SakerMobileSecuritySettingsPatch,
  SakerMobileSecuritySnapshot,
  SakerMobileStatus
} from '../../shared/saker-mobile'

export type {
  SakerMobilePermission,
  SakerMobileSecuritySettingsPatch,
  SakerMobileSecuritySnapshot,
  SakerMobileStatus
} from '../../shared/saker-mobile'

export type SakerMobileApi = {
  getStatus: () => Promise<SakerMobileStatus>
  start: () => Promise<SakerMobileStatus>
  stop: () => Promise<SakerMobileStatus>
  rotateToken: () => Promise<SakerMobileStatus>
  getSecurity: () => Promise<SakerMobileSecuritySnapshot>
  updateSecurity: (patch: SakerMobileSecuritySettingsPatch) => Promise<SakerMobileSecuritySnapshot>
  approvePairing: (requestId: string) => Promise<SakerMobileSecuritySnapshot>
  rejectPairing: (requestId: string) => Promise<SakerMobileSecuritySnapshot>
  revokeDevice: (deviceId: string) => Promise<SakerMobileSecuritySnapshot>
  setDevicePermissions: (
    deviceId: string,
    permissions: SakerMobilePermission[]
  ) => Promise<SakerMobileSecuritySnapshot>
  revokeAllSessions: () => Promise<SakerMobileSecuritySnapshot>
  emergencyLock: () => Promise<SakerMobileStatus>
}
