import {
  SAKER_RELEASES_REPO,
  normalizeSakerReleaseTag,
  type GitHubRelease
} from './saker-release-selection'

export const SAKER_RELEASES_ATOM_URL = `https://github.com/${SAKER_RELEASES_REPO}/releases.atom`
const ENTRY_RE = /<entry>([\s\S]*?)<\/entry>/g

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_match, decimal: string) =>
      String.fromCodePoint(Number.parseInt(decimal, 10))
    )
    .replace(/&amp;/g, '&')
}

function releaseNotesText(html: string): string {
  const stripped = decodeXml(html)
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  return decodeXml(stripped)
}

function syntheticAssets(tag: string): GitHubRelease['assets'] {
  const base = `https://github.com/${SAKER_RELEASES_REPO}/releases/download/${encodeURIComponent(tag)}`
  return [
    {
      name: 'saker-windows-setup.exe',
      browser_download_url: `${base}/saker-windows-setup.exe`,
      size: null
    },
    {
      name: 'saker-windows-setup.exe.sha256',
      browser_download_url: `${base}/saker-windows-setup.exe.sha256`,
      size: null
    }
  ]
}

export function parseSakerReleasesAtom(xml: string): GitHubRelease[] {
  const releases: GitHubRelease[] = []
  for (const entry of xml.matchAll(ENTRY_RE)) {
    const body = entry[1]
    const link = body.match(/<link[^>]*href="([^"]+)"/)
    const href = link ? decodeXml(link[1]) : ''
    const tag = href.match(/\/releases\/tag\/([^/?#]+)$/)?.[1]
    if (!tag) {
      continue
    }
    const title = body.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ''
    const content = body.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] ?? ''
    const updated = body.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ?? null
    const decodedTag = decodeXml(tag)
    const version = normalizeSakerReleaseTag(decodedTag)
    releases.push({
      tag_name: decodedTag,
      name: decodeXml(title).trim() || `Saker ${version}`,
      body: releaseNotesText(content),
      html_url: href,
      published_at: updated,
      draft: false,
      prerelease: version.includes('-'),
      assets: syntheticAssets(decodedTag)
    })
  }
  return releases
}
