export type SakerMobileState = 'stopped' | 'starting' | 'running' | 'error'

export type SakerMobileTunnelStatus = {
  enabled: boolean
  state: string
  error: string | null
  attempt: number
  url: string | null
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
}
