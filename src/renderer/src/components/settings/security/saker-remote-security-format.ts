import type { SakerMobilePermission } from '../../../../../shared/saker-mobile'

export const PERMISSION_LABELS: Record<SakerMobilePermission, string> = {
  'chats:read': 'Ler chats',
  'chats:send': 'Enviar mensagens e imagens',
  'chats:actions': 'Responder perguntas e interromper'
}

export const PERMISSIONS: SakerMobilePermission[] = ['chats:read', 'chats:send', 'chats:actions']

export const EVENT_LABELS: Record<string, string> = {
  pairing_requested: 'Pedido de pareamento',
  pairing_approved: 'Dispositivo aprovado',
  pairing_rejected: 'Pareamento rejeitado',
  pairing_cancelled: 'Pareamento cancelado',
  pairing_link_rotated: 'QR code regenerado',
  auth_challenge: 'Desafio de autenticação',
  auth_verify: 'Autenticação',
  rate_limited: 'Limite de tentativas',
  permission_denied: 'Permissão negada',
  device_revoked: 'Dispositivo revogado',
  device_permissions_changed: 'Permissões alteradas',
  session_expired: 'Sessão expirada',
  session_revoked: 'Sessão encerrada',
  all_sessions_revoked: 'Todas as sessões encerradas',
  emergency_lock: 'Bloqueio de emergência',
  security_settings_changed: 'Configuração alterada',
  origin_changed: 'Endereço do túnel alterado'
}

export function messageFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function formatDateTime(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'Nunca'
  }
  return new Date(value).toLocaleString('pt-BR')
}

export function outcomeLabel(outcome: string): string {
  if (outcome === 'failure') {
    return 'falhou'
  }
  if (outcome === 'blocked') {
    return 'bloqueado'
  }
  if (outcome === 'success') {
    return 'ok'
  }
  return 'info'
}
