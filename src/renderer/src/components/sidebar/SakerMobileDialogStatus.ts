import type { SakerMobileStatus } from '../../../../shared/saker-mobile'

export function statusBadge(status: SakerMobileStatus | null): {
  label: string
  className: string
} {
  if (!status) {
    return { label: 'Carregando…', className: 'border-border bg-card text-muted-foreground' }
  }
  if (status.state === 'starting') {
    return {
      label: 'Iniciando…',
      className:
        'border-status-warning-border bg-status-warning-background text-status-warning-text'
    }
  }
  if (status.state === 'error') {
    return { label: 'Erro', className: 'border-destructive/30 bg-destructive/10 text-destructive' }
  }
  if (status.state === 'running') {
    if (status.tunnel.state === 'running' && status.links.public) {
      return {
        label: 'Pronto para conectar',
        className: 'border-status-success-border bg-status-success-background text-status-success'
      }
    }
    if (status.tunnel.state === 'error') {
      return {
        label: 'Túnel indisponível',
        className: 'border-destructive/30 bg-destructive/10 text-destructive'
      }
    }
    return {
      label: 'Abrindo túnel…',
      className:
        'border-status-warning-border bg-status-warning-background text-status-warning-text'
    }
  }
  return { label: 'Desligado', className: 'border-border bg-card text-muted-foreground' }
}
