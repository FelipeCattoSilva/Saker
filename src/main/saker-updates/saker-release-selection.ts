import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { UpdateStatus } from '../../shared/updater/update-status-types'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../shared/app-lifecycle/identity/app-version'

export const SAKER_RELEASES_REPO = 'FelipeCattoSilva/Saker'
export const SAKER_RELEASES_API_URL = `https://api.github.com/repos/${SAKER_RELEASES_REPO}/releases?per_page=30`
const SHA256_RE = /\b[a-f0-9]{64}\b/i

export type GitHubReleaseAsset = {
  name: string
  browser_download_url: string
  size?: number | null
}

export type GitHubRelease = {
  tag_name: string
  name?: string | null
  body?: string | null
  html_url: string
  published_at?: string | null
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubReleaseAsset[]
}

export type SelectedSakerRelease = {
  release: GitHubRelease
  version: string
  installer: GitHubReleaseAsset
  checksum: GitHubReleaseAsset
}

export type AvailableRelease = {
  version: string
  releaseUrl: string
  title: string
  description: string
  installerName: string
  installerUrl: string
  installerSize: number
  checksumUrl: string
}

export type StagedRelease = {
  version: string
  releaseUrl: string
  installerPath: string
}

export function normalizeSakerReleaseTag(tag: string): string {
  return tag.trim().replace(/^v/i, '')
}

export function parseChecksumFile(content: string): string | null {
  return content.match(SHA256_RE)?.[0]?.toLowerCase() ?? null
}

function findInstallerAsset(release: GitHubRelease): GitHubReleaseAsset | null {
  const assets = Array.isArray(release.assets) ? release.assets : []
  return (
    assets.find((asset) => /^saker-windows-setup\.exe$/i.test(asset.name)) ??
    assets.find((asset) => /\.exe$/i.test(asset.name) && /setup/i.test(asset.name)) ??
    null
  )
}

function findChecksumAsset(
  release: GitHubRelease,
  installer: GitHubReleaseAsset
): GitHubReleaseAsset | null {
  const assets = Array.isArray(release.assets) ? release.assets : []
  return (
    assets.find((asset) => asset.name === `${installer.name}.sha256`) ??
    assets.find((asset) => /\.sha256$/i.test(asset.name)) ??
    null
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isGitHubRelease(value: unknown): value is GitHubRelease {
  return isRecord(value) && typeof value.tag_name === 'string' && typeof value.html_url === 'string'
}

export function selectLatestSakerRelease(
  releases: readonly unknown[],
  currentVersion: string
): SelectedSakerRelease | null {
  if (!isValidAppVersion(currentVersion)) {
    throw new Error('A versão atual do Saker não pôde ser identificada.')
  }
  const candidates = releases
    .filter(isGitHubRelease)
    .filter((release) => !release.draft && !release.prerelease)
    .map((release) => ({
      release,
      version: normalizeSakerReleaseTag(release.tag_name)
    }))
    .filter((candidate) => isValidAppVersion(candidate.version))
    .sort((left, right) => compareAppVersions(right.version, left.version))
  const latest = candidates[0]
  if (!latest) {
    return null
  }
  if (compareAppVersions(latest.version, currentVersion) <= 0) {
    return null
  }
  const installer = findInstallerAsset(latest.release)
  if (!installer) {
    throw new Error(`A release ${latest.release.tag_name} não tem instalador do Windows anexado.`)
  }
  const checksum = findChecksumAsset(latest.release, installer)
  if (!checksum) {
    throw new Error(
      `A release ${latest.release.tag_name} não tem arquivo .sha256 para verificar o instalador.`
    )
  }
  return { release: latest.release, version: latest.version, installer, checksum }
}

export function buildWindowsUpdateScript(options: {
  appPid: number
  installerPath: string
  targetPath: string
}): string {
  const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `Wait-Process -Id ${options.appPid} -Timeout 120 -ErrorAction SilentlyContinue`,
    'Start-Sleep -Milliseconds 400',
    `$installer = ${quote(options.installerPath)}`,
    `$target = ${quote(options.targetPath)}`,
    "$process = Start-Process -FilePath $installer -ArgumentList '--updated','/S' -Wait -PassThru",
    'if ($process.ExitCode -eq 0) {',
    '  Start-Sleep -Milliseconds 500',
    '  Start-Process -FilePath $target',
    '}',
    ''
  ].join('\r\n')
}

export function updateErrorStatus(
  message: string,
  options: { userInitiated?: boolean; version?: string; retryable?: boolean } = {}
): UpdateStatus {
  return {
    state: 'error',
    message,
    ...(options.userInitiated !== undefined ? { userInitiated: options.userInitiated } : {}),
    ...(options.version !== undefined ? { version: options.version } : {}),
    ...(options.retryable !== undefined ? { retryable: options.retryable } : {})
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export function sakerApiHeaders(currentVersion: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `Saker/${currentVersion}`
  }
  const token = process.env.SAKER_GITHUB_TOKEN?.trim()
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  return headers
}
