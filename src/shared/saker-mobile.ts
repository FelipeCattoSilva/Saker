export type SakerMobileState = 'stopped' | 'starting' | 'running' | 'error'

export type SakerMobilePermission = 'chats:read' | 'chats:send' | 'chats:actions'

export type SakerMobileTunnelStatus = {
  enabled: boolean
  state: string
  error: string | null
  attempt: number
  url: string | null
  protected: boolean
}

export type SakerMobileSakerStatus = {
  connected: boolean
  error: string | null
  sessionCount: number
  projectCount: number
}

export type SakerMobileLinks = {
  public: string | null
  local: string | null
  lan: string[]
}

export type SakerMobilePendingPairing = {
  id: string
  deviceName: string
  verificationCode: string
  requestedAt: number
  expiresAt: number
}

export type SakerMobileSecuritySummary = {
  authorizedEmail: string
  maxDevices: number
  deviceCount: number
  pendingPairings: SakerMobilePendingPairing[]
}

export type SakerMobileDevice = {
  id: string
  name: string
  createdAt: number
  lastAccessAt: number | null
  permissions: SakerMobilePermission[]
}

export type SakerMobileSession = {
  id: string
  deviceId: string
  deviceName: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
}

export type SakerMobileAuthHistoryEntry = {
  at: number
  type: string
  outcome: string
  deviceId: string | null
  deviceName: string | null
  detail: string | null
}

export type SakerMobileSecuritySnapshot = {
  authorizedEmail: string
  maxDevices: number
  devices: SakerMobileDevice[]
  sessions: SakerMobileSession[]
  history: SakerMobileAuthHistoryEntry[]
  pendingPairings: SakerMobilePendingPairing[]
  pairing: {
    active: boolean
    expiresAt: number | null
  }
}

export type SakerMobileSecuritySettingsPatch = {
  authorizedEmail?: string
  maxDevices?: number
}

export type SakerMobileStatus = {
  state: SakerMobileState
  error: string | null
  tunnel: SakerMobileTunnelStatus
  saker: SakerMobileSakerStatus
  links: SakerMobileLinks
  primaryUrl: string | null
  qrDataUrl: string | null
  localPanelUrl: string | null
  startedAt: number | null
  security: SakerMobileSecuritySummary
}
