import { Check, CircleAlert, Copy, Loader2, QrCode, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { SakerMobileStatus } from '../../../../shared/saker-mobile'

type SakerMobileQrPanelProps = {
  status: SakerMobileStatus | null
  busy: boolean
  copied: boolean
  onCopy: (link: string | null) => void
  onEnlarge: () => void
  onRestart: () => void
  onStart: () => void
}

export function SakerMobileQrPanel({
  status,
  busy,
  copied,
  onCopy,
  onEnlarge,
  onRestart,
  onStart
}: SakerMobileQrPanelProps): React.JSX.Element {
  const running = status?.state === 'running'
  const publicLink = status?.links.public ?? null
  const tunnelReady =
    running &&
    status?.tunnel.state === 'running' &&
    Boolean(publicLink) &&
    Boolean(status?.qrDataUrl)
  const tunnelError = running ? status?.tunnel.error : null
  const pendingPairings = status?.security.pendingPairings ?? []
  const limitReached = Boolean(status && status.security.deviceCount >= status.security.maxDevices)

  return (
    <div className="flex min-w-0 flex-col items-center gap-3 rounded-xl border border-border/60 bg-card/40 p-4">
      {tunnelReady ? (
        <>
          <button
            type="button"
            onClick={onEnlarge}
            className="rounded-xl border border-border/60 bg-white p-3 transition-opacity hover:opacity-90"
            aria-label="Ampliar QR code para conectar o celular"
          >
            <img
              src={status?.qrDataUrl ?? ''}
              alt="QR code para conectar o celular ao Saker Mobile"
              className="block size-[216px]"
              style={{ imageRendering: 'pixelated' }}
            />
          </button>
          <p className="text-center text-xs leading-relaxed text-muted-foreground">
            QR code temporário de uso único. Escaneie com a câmera do celular e toque nele para
            ampliar.
          </p>
          {publicLink && (
            <div className="flex w-full flex-col gap-1.5">
              <span className="text-center text-[11px] text-muted-foreground">
                Ou copie o link temporário:
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onCopy(publicLink)}
                aria-label="Copiar link do Saker Mobile"
                className="h-auto max-w-full justify-between"
              >
                <span className="min-w-0 flex-1 text-left font-mono text-2xs leading-tight break-all whitespace-normal">
                  {publicLink}
                </span>
                {copied ? (
                  <Check className="size-3.5 shrink-0 text-status-success" aria-hidden />
                ) : (
                  <Copy className="size-3.5 shrink-0" aria-hidden />
                )}
              </Button>
            </div>
          )}
        </>
      ) : status?.state === 'starting' ? (
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="size-7 animate-spin text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">Iniciando o Saker Mobile…</p>
          <p className="text-xs text-muted-foreground">
            Preparando o servidor local e o túnel seguro.
          </p>
        </div>
      ) : running ? (
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
          {pendingPairings.length > 0 ? (
            <>
              <Loader2 className="size-7 animate-spin text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">Aguardando aprovação no PC</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Confira o código no celular e aprove o dispositivo ao lado.
              </p>
            </>
          ) : limitReached && status?.tunnel.state !== 'error' ? (
            <>
              <CircleAlert className="size-7 text-destructive" aria-hidden />
              <p className="text-sm font-medium">Limite de dispositivos atingido</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Revogue um dispositivo em Ajustes → Segurança remota para parear outro.
              </p>
            </>
          ) : (
            <>
              {status?.tunnel.state === 'error' ? (
                <CircleAlert className="size-7 text-destructive" aria-hidden />
              ) : (
                <Loader2 className="size-7 animate-spin text-muted-foreground" aria-hidden />
              )}
              <p className="text-sm font-medium">
                {status?.tunnel.state === 'error'
                  ? 'Não consegui abrir o túnel protegido'
                  : 'Abrindo o túnel HTTPS protegido…'}
              </p>
              {tunnelError && (
                <p className="max-w-[220px] text-xs leading-relaxed text-muted-foreground">
                  {tunnelError}
                </p>
              )}
              {status?.tunnel.state === 'error' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={onRestart}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                  Tentar de novo
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  O QR code aparece aqui em instantes.
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
          {status?.state === 'error' ? (
            <CircleAlert className="size-7 text-destructive" aria-hidden />
          ) : (
            <QrCode className="size-7 text-muted-foreground" aria-hidden />
          )}
          <p className="text-sm font-medium">
            {status?.state === 'error'
              ? 'Não consegui iniciar o Saker Mobile'
              : 'Conecte seu celular'}
          </p>
          {status?.error && (
            <p className="max-w-[230px] text-xs leading-relaxed text-muted-foreground">
              {status.error}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={status?.state === 'error' ? onRestart : onStart}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden />
            )}
            {status?.state === 'error' ? 'Tentar de novo' : 'Iniciar Saker Mobile'}
          </Button>
        </div>
      )}
    </div>
  )
}
