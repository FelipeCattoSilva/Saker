import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, QrCode, RefreshCw, ShieldAlert, Smartphone, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { SakerMobileStatus } from '../../../../shared/saker-mobile'
import { statusBadge } from './SakerMobileDialogStatus'
import { SakerMobileQrPanel } from './SakerMobileQrPanel'

function messageFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function SakerMobileDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const api = window.api.sakerMobile
  const [status, setStatus] = useState<SakerMobileStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [qrEnlarged, setQrEnlarged] = useState(false)
  const autoStartTried = useRef(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    const stopPolling = installWindowVisibilityInterval({
      intervalMs: 1200,
      run: () => {
        if (cancelled) {
          return
        }
        void api
          .getStatus()
          .then((next) => {
            if (!cancelled) {
              setStatus(next)
            }
          })
          .catch(() => undefined)
      }
    })
    void (async () => {
      try {
        const initial = await api.getStatus()
        if (cancelled) {
          return
        }
        setStatus(initial)
        if (!autoStartTried.current && initial.state === 'stopped') {
          autoStartTried.current = true
          setBusy(true)
          const started = await api.start()
          if (!cancelled) {
            setStatus(started)
          }
        }
      } catch (caught) {
        if (!cancelled) {
          setError(messageFromError(caught))
        }
      }
      if (!cancelled) {
        setBusy(false)
      }
    })()
    return () => {
      cancelled = true
      stopPolling()
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [api])

  const runAction = useCallback(
    async (action: () => Promise<SakerMobileStatus>): Promise<void> => {
      if (busy) {
        return
      }
      setBusy(true)
      setError('')
      try {
        setStatus(await action())
      } catch (caught) {
        setError(messageFromError(caught))
      }
      setBusy(false)
    },
    [busy]
  )

  const start = (): void => {
    autoStartTried.current = true
    void runAction(() => api.start())
  }

  const restart = (): void => {
    autoStartTried.current = true
    void runAction(async () => {
      await api.stop()
      return api.start()
    })
  }

  const stop = (): void => {
    void runAction(() => api.stop())
  }

  const rotateToken = (): void => {
    if (
      !window.confirm(
        'Gerar um novo QR code? O QR atual e pedidos pendentes serão invalidados. Dispositivos já aprovados continuam vinculados.'
      )
    ) {
      return
    }
    autoStartTried.current = true
    void runAction(() => api.rotateToken())
  }

  const runPairingAction = async (
    action: (requestId: string) => Promise<unknown>,
    requestId: string
  ): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    setError('')
    try {
      await action(requestId)
      setStatus(await api.getStatus())
    } catch (caught) {
      setError(messageFromError(caught))
    }
    setBusy(false)
  }

  const copyLink = async (link: string | null): Promise<void> => {
    if (!link) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(link)
      setCopied(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 2000)
    } catch {
      setError('Não consegui copiar o link.')
    }
  }

  const running = status?.state === 'running'
  const tunnelReady =
    running &&
    status?.tunnel.state === 'running' &&
    Boolean(status?.links.public) &&
    Boolean(status?.qrDataUrl)
  const pendingPairings = status?.security.pendingPairings ?? []
  const badge = statusBadge(status)

  return (
    <>
      <Dialog
        open
        onOpenChange={(value) => {
          if (!value) {
            onClose()
          }
        }}
      >
        <DialogContent
          surface="panel"
          className="flex max-h-[92vh] w-[calc(100vw-24px)] max-w-[860px] flex-col overflow-hidden sm:max-w-[860px]"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3 pr-12">
            <Smartphone className="size-5 shrink-0 text-ai-action-accent" aria-hidden />
            <div className="min-w-0 flex-1">
              <DialogTitle>Saker Mobile</DialogTitle>
              <DialogDescription size="compact">
                Conecte o celular aos chats e agentes deste PC pelo navegador.
              </DialogDescription>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${badge.className}`}
            >
              <span className="size-1.5 rounded-full bg-current" aria-hidden />
              {badge.label}
            </span>
          </div>

          <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-4">
            <div className="grid gap-4 md:grid-cols-[minmax(0,270px)_minmax(0,1fr)]">
              <SakerMobileQrPanel
                status={status}
                busy={busy}
                copied={copied}
                onCopy={(link) => void copyLink(link)}
                onEnlarge={() => setQrEnlarged(true)}
                onRestart={restart}
                onStart={start}
              />

              <div className="flex min-w-0 flex-col gap-3">
                {pendingPairings.map((pending) => (
                  <div
                    key={pending.id}
                    className="rounded-lg border border-status-warning-border bg-status-warning-background p-3"
                  >
                    <p className="text-sm font-medium">Novo dispositivo aguardando aprovação</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Confira se o código exibido no celular é exatamente este antes de aprovar:
                    </p>
                    <p
                      className="my-2 text-center font-mono text-3xl font-semibold tracking-[0.18em] text-foreground"
                      aria-label={`Código de verificação ${pending.verificationCode}`}
                    >
                      {pending.verificationCode}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {pending.deviceName} · pedido às{' '}
                      {new Date(pending.requestedAt).toLocaleTimeString('pt-BR')}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void runPairingAction(api.approvePairing, pending.id)}
                      >
                        Aprovar dispositivo
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void runPairingAction(api.rejectPairing, pending.id)}
                      >
                        Rejeitar
                      </Button>
                    </div>
                  </div>
                ))}

                <ol className="flex flex-col gap-2.5 text-sm">
                  <li className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground">
                      1
                    </span>
                    <span>Escaneie o QR code temporário com a câmera do celular.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground">
                      2
                    </span>
                    <span>
                      Compare o código no celular com o exibido aqui e aprove o dispositivo neste
                      PC.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground">
                      3
                    </span>
                    <span>
                      Depois de aprovado, converse com os agentes, veja a transcrição, anexe imagens
                      e dite por voz pelo navegador do celular.
                    </span>
                  </li>
                </ol>

                {running && (
                  <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs">
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${
                        status?.saker.connected ? 'bg-status-success' : 'bg-destructive'
                      }`}
                      aria-hidden
                    />
                    <span className="min-w-0 leading-relaxed">
                      {status?.saker.connected
                        ? `Saker conectado — ${status.saker.sessionCount} chat${
                            status.saker.sessionCount === 1 ? '' : 's'
                          } em ${status.saker.projectCount} projeto${
                            status.saker.projectCount === 1 ? '' : 's'
                          }.`
                        : `Saker sem conexão${
                            status?.saker.error ? `: ${status.saker.error}` : '.'
                          }`}
                    </span>
                  </div>
                )}

                {running && status?.security && (
                  <div className="space-y-1 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs text-muted-foreground">
                    <p>
                      {status.security.authorizedEmail
                        ? `E-mail autorizado no túnel protegido: ${status.security.authorizedEmail}`
                        : 'Configure o e-mail autorizado em Ajustes → Segurança remota para abrir o túnel protegido.'}
                    </p>
                    <p>
                      Dispositivos vinculados: {status.security.deviceCount} de{' '}
                      {status.security.maxDevices}
                    </p>
                  </div>
                )}

                <div className="flex items-start gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-xs text-muted-foreground">
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <p className="min-w-0 leading-relaxed">
                    O QR e o link são temporários e não dão acesso sozinhos. Só dispositivos
                    aprovados por você podem ler e enviar mensagens, anexar imagens e responder
                    permissões nos seus chats.
                  </p>
                </div>

                {error && (
                  <p role="alert" className="text-xs text-destructive">
                    {error}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  {running || status?.state === 'starting' ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={stop}
                      >
                        <Square className="size-3.5" aria-hidden />
                        Parar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || status?.state === 'starting'}
                        onClick={rotateToken}
                      >
                        <RefreshCw className="size-3.5" aria-hidden />
                        Gerar novo código
                      </Button>
                    </>
                  ) : (
                    <Button type="button" size="sm" disabled={busy} onClick={start}>
                      {busy ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <QrCode className="size-3.5" aria-hidden />
                      )}
                      Iniciar Saker Mobile
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {tunnelReady && status?.qrDataUrl ? (
        <Dialog open={qrEnlarged} onOpenChange={setQrEnlarged}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Escaneie com o celular</DialogTitle>
              <DialogDescription>
                Abra a câmera do celular e aponte para o QR code temporário do Saker Mobile.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3">
              <div className="rounded-xl border border-border/60 bg-white p-4">
                <img
                  src={status.qrDataUrl}
                  alt="QR code ampliado para conectar o celular"
                  className="block size-[320px]"
                  style={{ imageRendering: 'pixelated' }}
                />
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
