import type { SakerMobileStatus } from '../../shared/saker-mobile'

export type { SakerMobileStatus } from '../../shared/saker-mobile'

export type SakerMobileApi = {
  getStatus: () => Promise<SakerMobileStatus>
  start: () => Promise<SakerMobileStatus>
  stop: () => Promise<SakerMobileStatus>
  rotateToken: () => Promise<SakerMobileStatus>
}
