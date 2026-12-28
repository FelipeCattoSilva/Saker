import type { SakerMobileAuthHistoryEntry } from '../../../../../shared/saker-mobile'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { EVENT_LABELS, formatDateTime, outcomeLabel } from './saker-remote-security-format'

export function SakerRemoteSecurityHistorySection({
  history
}: {
  history: SakerMobileAuthHistoryEntry[]
}): React.JSX.Element {
  return (
    <SettingsGroup
      title="Histórico de tentativas de autenticação"
      description="Últimos eventos de pareamento, autenticação, revogação e bloqueios."
    >
      <div data-settings-row="" className="space-y-2 py-4">
        {history.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhuma tentativa registrada ainda.</p>
        ) : (
          history.slice(0, 30).map((entry, index) => (
            <div
              key={`${entry.at}-${entry.type}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 py-1 text-xs last:border-b-0"
            >
              <span>
                {EVENT_LABELS[entry.type] ?? entry.type}
                {entry.deviceName ? ` · ${entry.deviceName}` : ''}
              </span>
              <span className="text-muted-foreground">
                {outcomeLabel(entry.outcome)} · {formatDateTime(entry.at)}
                {entry.detail ? ` · ${entry.detail}` : ''}
              </span>
            </div>
          ))
        )}
      </div>
    </SettingsGroup>
  )
}
