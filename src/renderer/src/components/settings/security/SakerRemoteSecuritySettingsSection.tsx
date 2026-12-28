import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type {
  SakerMobilePermission,
  SakerMobileSecuritySnapshot,
  SakerMobileStatus
} from '../../../../../shared/saker-mobile'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import {
  PERMISSIONS,
  PERMISSION_LABELS,
  formatDateTime,
  messageFromError
} from './saker-remote-security-format'
import { SakerRemoteSecurityHistorySection } from './SakerRemoteSecurityHistorySection'

export function SakerRemoteSecuritySettingsSection(): React.JSX.Element {
  const api = window.api.sakerMobile
  const [status, setStatus] = useState<SakerMobileStatus | null>(null)
  const [snapshot, setSnapshot] = useState<SakerMobileSecuritySnapshot | null>(null)
  const [emailDraft, setEmailDraft] = useState<string | null>(null)
  const [maxDraft, setMaxDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = (): void => {
      void Promise.all([api.getStatus(), api.getSecurity()])
        .then(([nextStatus, nextSnapshot]) => {
          if (cancelled) {
            return
          }
          setStatus(nextStatus)
          setSnapshot(nextSnapshot)
        })
        .catch(() => undefined)
    }
    const stopPolling = installWindowVisibilityInterval({ intervalMs: 2500, run: load })
    return () => {
      cancelled = true
      stopPolling()
    }
  }, [api])

  useEffect(() => {
    if (snapshot && emailDraft === null) {
      setEmailDraft(snapshot.authorizedEmail)
    }
  }, [snapshot, emailDraft])

  useEffect(() => {
    if (snapshot && maxDraft === null) {
      setMaxDraft(String(snapshot.maxDevices))
    }
  }, [snapshot, maxDraft])

  const run = async (action: () => Promise<unknown>, successMessage: string): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      const [nextStatus, nextSnapshot] = await Promise.all([api.getStatus(), api.getSecurity()])
      setStatus(nextStatus)
      setSnapshot(nextSnapshot)
      setEmailDraft(nextSnapshot.authorizedEmail)
      setMaxDraft(String(nextSnapshot.maxDevices))
      setMessage(successMessage)
    } catch (caught) {
      setError(messageFromError(caught))
    }
    setBusy(false)
  }

  const saveEmail = (): void => {
    const email = (emailDraft ?? '').trim()
    void run(
      () => api.updateSecurity({ authorizedEmail: email }),
      email
        ? 'E-mail autorizado salvo. O túnel foi reiniciado para aplicar a proteção.'
        : 'E-mail autorizado removido; o túnel protegido não será aberto sem um e-mail.'
    )
  }

  const saveMaxDevices = (): void => {
    const limit = Number(maxDraft)
    void run(
      () => api.updateSecurity({ maxDevices: limit }),
      `Limite de dispositivos atualizado para ${limit}.`
    )
  }

  const togglePermission = (
    deviceId: string,
    permission: SakerMobilePermission,
    checked: boolean
  ): void => {
    const device = snapshot?.devices.find((entry) => entry.id === deviceId)
    if (!device) {
      return
    }
    const next = checked
      ? [...device.permissions.filter((entry) => entry !== permission), permission]
      : device.permissions.filter((entry) => entry !== permission)
    void run(
      () => api.setDevicePermissions(deviceId, next),
      'Permissões do dispositivo atualizadas.'
    )
  }

  const running = status?.state === 'running'
  const pendingPairings = snapshot?.pendingPairings ?? []
  const devices = snapshot?.devices ?? []
  const sessions = snapshot?.sessions ?? []
  const history = snapshot?.history ?? []

  return (
    <div className="space-y-6">
      <SettingsGroup
        title="Acesso remoto"
        description="Controle o túnel protegido do Saker Mobile. Novos dispositivos só entram após aprovação neste PC."
      >
        <div data-settings-row="" className="space-y-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                {running ? 'Acesso remoto ativo' : 'Acesso remoto desativado'}
              </p>
              <p className="text-xs text-muted-foreground">
                {status?.tunnel.protected
                  ? 'Túnel HTTPS protegido pelo Cloudflare e por pareamento de dispositivo.'
                  : status?.tunnel.error
                    ? status.tunnel.error
                    : 'O servidor local escuta apenas em 127.0.0.1 e não expõe portas na rede.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={running ? 'outline' : 'default'}
                disabled={busy}
                onClick={() =>
                  void run(
                    () => (running ? api.stop() : api.start()),
                    running ? 'Acesso remoto desativado.' : 'Acesso remoto ativado.'
                  )
                }
              >
                {running ? 'Desativar acesso remoto' : 'Ativar acesso remoto'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !running}
                onClick={() => void run(() => api.rotateToken(), 'Novo QR code temporário gerado.')}
              >
                Regenerar link de conexão
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
            <p className="min-w-0 text-xs text-muted-foreground">
              Bloqueio de emergência encerra todas as sessões, revoga os dispositivos vinculados e
              desativa o acesso remoto imediatamente.
            </p>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Acionar o bloqueio de emergência? Todos os dispositivos e sessões serão revogados e será preciso parear de novo.'
                  )
                ) {
                  void run(
                    () => api.emergencyLock(),
                    'Bloqueio de emergência acionado. Dispositivos e sessões revogados.'
                  )
                }
              }}
            >
              Bloqueio de emergência
            </Button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="E-mail autorizado e limite de dispositivos"
        description="O e-mail é exigido pelo túnel protegido da Cloudflare e não substitui a aprovação do aparelho."
      >
        <div data-settings-row="" className="space-y-4 py-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1 space-y-1">
              <label htmlFor="saker-mobile-email" className="text-xs font-medium">
                E-mail autorizado no túnel
              </label>
              <Input
                id="saker-mobile-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="seu@email.com"
                value={emailDraft ?? ''}
                onChange={(event) => setEmailDraft(event.target.value)}
              />
            </div>
            <Button type="button" size="sm" disabled={busy} onClick={saveEmail}>
              Salvar e-mail
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-40 space-y-1">
              <label htmlFor="saker-mobile-max-devices" className="text-xs font-medium">
                Máximo de dispositivos
              </label>
              <Input
                id="saker-mobile-max-devices"
                type="number"
                min={1}
                max={10}
                value={maxDraft ?? '1'}
                onChange={(event) => setMaxDraft(event.target.value)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={saveMaxDevices}
            >
              Salvar limite
            </Button>
            <p className="text-xs text-muted-foreground">
              Padrão: 1 dispositivo autorizado por vez.
            </p>
          </div>
        </div>
      </SettingsGroup>

      {pendingPairings.length > 0 && (
        <SettingsGroup
          title="Pareamentos aguardando aprovação"
          description="Confira se o código no celular é igual ao exibido abaixo antes de aprovar."
        >
          <div data-settings-row="" className="space-y-3 py-4">
            {pendingPairings.map((pending) => (
              <div
                key={pending.id}
                className="rounded-lg border border-status-warning-border bg-status-warning-background p-3"
              >
                <p className="text-center font-mono text-2xl font-semibold tracking-[0.18em]">
                  {pending.verificationCode}
                </p>
                <p className="mt-1 text-center text-xs text-muted-foreground">
                  {pending.deviceName} · {formatDateTime(pending.requestedAt)}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api.approvePairing(pending.id), 'Dispositivo aprovado.')
                    }
                  >
                    Aprovar dispositivo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api.rejectPairing(pending.id),
                        'Pedido de pareamento rejeitado.'
                      )
                    }
                  >
                    Rejeitar
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup
        title="Dispositivos vinculados"
        description="Cada dispositivo usa uma chave privada não exportável e assinaturas de uso único."
      >
        <div data-settings-row="" className="space-y-4 py-4">
          {devices.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nenhum dispositivo vinculado. Abra o botão Mobile na barra lateral e escaneie o QR
              code temporário no celular.
            </p>
          ) : (
            devices.map((device) => (
              <div key={device.id} className="space-y-2 rounded-lg border border-border/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{device.name}</p>
                    <p className="text-xs text-muted-foreground">
                      Vinculado em {formatDateTime(device.createdAt)} · Último acesso:{' '}
                      {formatDateTime(device.lastAccessAt)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Revogar o dispositivo ${device.name}? A sessão dele será encerrada imediatamente.`
                        )
                      ) {
                        void run(
                          () => api.revokeDevice(device.id),
                          'Dispositivo revogado. As sessões dele foram encerradas.'
                        )
                      }
                    }}
                  >
                    Revogar dispositivo
                  </Button>
                </div>
                <div className="flex flex-wrap gap-4">
                  {PERMISSIONS.map((permission) => (
                    <label key={permission} className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={device.permissions.includes(permission)}
                        disabled={busy}
                        onCheckedChange={(checked) =>
                          togglePermission(device.id, permission, checked === true)
                        }
                      />
                      {PERMISSION_LABELS[permission]}
                    </label>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Sessões ativas"
        description="Sessões usam cookies HttpOnly, expiram por inatividade e podem ser encerradas imediatamente."
      >
        <div data-settings-row="" className="space-y-3 py-4">
          {sessions.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhuma sessão ativa no momento.</p>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-xs"
              >
                <span>{session.deviceName}</span>
                <span className="text-muted-foreground">
                  Último acesso em {formatDateTime(session.lastSeenAt)} · expira em{' '}
                  {formatDateTime(session.expiresAt)}
                </span>
              </div>
            ))
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || sessions.length === 0}
            onClick={() =>
              void run(() => api.revokeAllSessions(), 'Todas as sessões foram encerradas.')
            }
          >
            Encerrar todas as sessões
          </Button>
        </div>
      </SettingsGroup>

      <SakerRemoteSecurityHistorySection history={history} />

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-status-success">
          {message}
        </p>
      )}
    </div>
  )
}
