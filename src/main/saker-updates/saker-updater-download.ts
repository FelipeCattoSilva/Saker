import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseChecksumFile, sha256File, type AvailableRelease } from './saker-release-selection'

const API_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000
const PROGRESS_INTERVAL_MS = 120

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export async function readRemoteChecksum(options: {
  fetch: FetchLike
  headers: Record<string, string>
  url: string
}): Promise<string> {
  const response = await options.fetch(options.url, {
    headers: options.headers,
    signal: AbortSignal.timeout(API_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new Error(`Não consegui baixar o checksum da release (HTTP ${response.status}).`)
  }
  const checksum = parseChecksumFile(await response.text())
  if (!checksum) {
    throw new Error('O arquivo .sha256 da release está inválido.')
  }
  return checksum
}

export async function downloadReleaseInstaller(options: {
  available: AvailableRelease
  expectedChecksum: string
  fetch: FetchLike
  headers: Record<string, string>
  installerPath: string
  onProgress: (percent: number) => void
}): Promise<void> {
  const { available, installerPath } = options
  const tempPath = `${installerPath}.download`
  await mkdir(dirname(installerPath), { recursive: true })
  await rm(tempPath, { force: true })
  try {
    const response = await options.fetch(available.installerUrl, {
      headers: options.headers,
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(
        `Não consegui baixar o instalador da versão ${available.version} (HTTP ${response.status}).`
      )
    }
    const totalBytes =
      Number(response.headers.get('content-length')) || available.installerSize || 0
    const reader = response.body?.getReader()
    if (!reader) {
      throw new Error('O GitHub não enviou o conteúdo do instalador.')
    }
    const file = await open(tempPath, 'w')
    let downloaded = 0
    let lastPercent = -1
    let lastProgressAt = 0
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) {
          break
        }
        if (chunk.value && chunk.value.byteLength > 0) {
          await file.write(chunk.value)
          downloaded += chunk.value.byteLength
          const percent =
            totalBytes > 0 ? Math.min(99, Math.floor((downloaded / totalBytes) * 100)) : 0
          const now = Date.now()
          if (
            percent !== lastPercent &&
            (now - lastProgressAt >= PROGRESS_INTERVAL_MS || percent === 99)
          ) {
            lastPercent = percent
            lastProgressAt = now
            options.onProgress(percent)
          }
        }
      }
    } finally {
      await file.close()
    }
    const actualChecksum = await sha256File(tempPath)
    if (actualChecksum !== options.expectedChecksum) {
      throw new Error('O instalador baixado não confere com o SHA-256 publicado na release.')
    }
    await rm(installerPath, { force: true })
    await rename(tempPath, installerPath)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw error
  }
}
