import type React from 'react'
import { useEffect, useState } from 'react'
import { CheckCircle2, Download, Loader2, RefreshCw, Rocket, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'
import { SettingsGroup } from '../section-layout/SettingsGroup'

function percentText(percent: number): string {
  return `${Math.max(0, Math.min(100, Math.round(percent)))}%`
}

export function GeneralUpdateSettingsSection({
  children
}: { children?: React.ReactNode } = {}): React.JSX.Element {
  const [version, setVersion] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const updateStatus = useAppStore((state) => state.updateStatus)

  useEffect(() => {
    let active = true
    void window.api.updater
      .getVersion()
      .then((value) => {
        if (active) {
          setVersion(value)
        }
      })
      .catch(() => {
        if (active) {
          setVersion(null)
        }
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    setActionError('')
  }, [updateStatus.state])

  const checkNow = (): void => {
    setActionError('')
    void window.api.updater.check({ includePrerelease: false }).catch((error) => {
      setActionError(error instanceof Error ? error.message : String(error))
    })
  }

  const downloadNow = (): void => {
    setActionError('')
    void window.api.updater.download().catch((error) => {
      setActionError(error instanceof Error ? error.message : String(error))
    })
  }

  const restartAndInstall = (): void => {
    setActionError('')
    void window.api.updater.quitAndInstall().catch((error) => {
      setActionError(error instanceof Error ? error.message : String(error))
    })
  }

  return (
    <SettingsGroup title="Sobre o Saker">
      <div data-settings-row="" className="space-y-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-semibold">Saker IDE</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Atualizações automáticas pelo GitHub Releases de FelipeCattoSilva/Saker.
            </p>
          </div>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">
            {version ? `v${version}` : 'Versão indisponível'}
          </span>
        </div>

        <div className="rounded-lg border border-border/60 bg-card/60 px-3 py-3">
          {updateStatus.state === 'idle' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Verifique se há uma versão nova do Saker pronta para baixar.
              </p>
              <Button type="button" size="sm" variant="outline" onClick={checkNow}>
                <RefreshCw className="size-3.5" aria-hidden />
                Verificar atualizações
              </Button>
            </div>
          )}

          {updateStatus.state === 'checking' && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Verificando releases no GitHub…
            </div>
          )}

          {updateStatus.state === 'not-available' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 className="size-4 text-status-success" aria-hidden />
                Você está na versão mais recente do Saker.
              </div>
              <Button type="button" size="sm" variant="outline" onClick={checkNow}>
                <RefreshCw className="size-3.5" aria-hidden />
                Verificar de novo
              </Button>
            </div>
          )}

          {updateStatus.state === 'available' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    Nova versão {updateStatus.version} disponível
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    O instalador será baixado do GitHub e verificado pelo SHA-256 da release.
                  </p>
                </div>
                <Button type="button" size="sm" onClick={downloadNow}>
                  <Download className="size-3.5" aria-hidden />
                  Baixar atualização
                </Button>
              </div>
              {updateStatus.changelog?.release.description && (
                <pre className="scrollbar-sleek max-h-36 overflow-y-auto rounded-md border border-border/60 bg-background/60 p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                  {updateStatus.changelog.release.description}
                </pre>
              )}
            </div>
          )}

          {updateStatus.state === 'downloading' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 font-medium">
                  <Download className="size-3.5" aria-hidden />
                  Baixando atualização {updateStatus.version}…
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {percentText(updateStatus.percent)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(updateStatus.percent)}
                className="h-1.5 overflow-hidden rounded-full bg-secondary"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${Math.max(0, Math.min(100, updateStatus.percent))}%` }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Pode continuar usando o Saker normalmente. O instalador fica guardado para aplicar
                depois.
              </p>
            </div>
          )}

          {updateStatus.state === 'downloaded' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <CheckCircle2 className="size-4 text-status-success" aria-hidden />
                  {updateStatus.installing
                    ? 'Reiniciando para instalar a atualização…'
                    : `Atualização ${updateStatus.version} pronta para instalar`}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  O Saker vai fechar, instalar a nova versão em silêncio e abrir de novo.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={Boolean(updateStatus.installing)}
                onClick={restartAndInstall}
              >
                {updateStatus.installing ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Rocket className="size-3.5" aria-hidden />
                )}
                Reiniciar e instalar
              </Button>
            </div>
          )}

          {updateStatus.state === 'error' && (
            <div className="space-y-2">
              <div className="flex items-start gap-2 text-xs">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                <div className="min-w-0">
                  <p className="font-medium text-destructive">Não foi possível atualizar</p>
                  <p className="mt-0.5 break-words text-muted-foreground">{updateStatus.message}</p>
                </div>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={checkNow}>
                <RefreshCw className="size-3.5" aria-hidden />
                Tentar de novo
              </Button>
            </div>
          )}

          {actionError && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {actionError}
            </p>
          )}
        </div>

        {children}
      </div>
    </SettingsGroup>
  )
}
