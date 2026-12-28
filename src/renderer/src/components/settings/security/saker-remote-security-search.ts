import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const getSakerRemoteSecuritySearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.security.remote.title', 'Segurança remota'),
    description: translate(
      'settings.security.remote.description',
      'Pareamento de dispositivos, túnel protegido, sessões e bloqueio de emergência do Saker Mobile.'
    ),
    keywords: [
      'saker mobile',
      'mobile',
      'remoto',
      'remote',
      'segurança',
      'security',
      'pareamento',
      'pairing',
      'dispositivo',
      'device',
      'sessão',
      'sessão ativa',
      'revogar',
      'revoke',
      'túnel',
      'tunnel',
      'cloudflare',
      'e-mail',
      'email',
      'bloqueio',
      'emergência',
      'emergency'
    ]
  }
])
