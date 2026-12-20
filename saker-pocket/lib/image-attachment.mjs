const IMAGE_ATTACHMENT_AGENTS = new Set([
  'claude',
  'openclaude',
  'codex',
  'gemini',
  'cursor',
  'copilot',
  'droid',
  'grok'
])
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'])
const POSIX_RAW_UNSAFE_RE = /[ "'`$;&|<>(){}[\]*?!#\\]/
const WINDOWS_RAW_UNSAFE_RE = /[ "'`$;&|<>(){}[\]*?!#^%]/

function getAgentImageHandling(agent) {
  return agent && IMAGE_ATTACHMENT_AGENTS.has(agent) ? 'attachment' : 'unsupported'
}

function isWindowsAbsolutePathLike(value) {
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\') || value.startsWith('//')
}

function formatNativeChatFileReference(filePath) {
  if (!/[\s@]/.test(filePath)) {
    return `@${filePath}`
  }
  if (!filePath.includes('"')) {
    return `@"${filePath}"`
  }
  if (!filePath.includes("'")) {
    return `@'${filePath}'`
  }
  return `@"${filePath.replace(/"/g, '\\"')}"`
}

function formatAgentImagePath(agent, filePath) {
  return getAgentImageHandling(agent) === 'attachment'
    ? filePath
    : formatNativeChatFileReference(filePath)
}

function hasControlByte(path) {
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

function shellEscapePath(path, targetShell) {
  if (targetShell === 'windows') {
    return /^[a-zA-Z0-9_./@:\\-]+$/.test(path) ? path : `"${path}"`
  }
  return path.replace(/[^a-zA-Z0-9_./@:\-\u0080-\uffff]/g, '\\$&')
}

function formatImageDropPasteText(path, targetShell) {
  if (hasControlByte(path)) {
    return null
  }
  const unsafeRe = targetShell === 'windows' ? WINDOWS_RAW_UNSAFE_RE : POSIX_RAW_UNSAFE_RE
  if (!unsafeRe.test(path)) {
    return path
  }
  return shellEscapePath(path, targetShell)
}

function bracketImagePaste(pasted) {
  return `\x1b[200~${pasted.split('\x1b').join('\u241b')}\x1b[201~`
}

/** Mirrors Saker's own mobile image paste formatting for each agent. */
export function buildTerminalImagePasteText(filePath, agent) {
  const id = typeof agent === 'string' ? agent.trim() : ''
  if (!id || id === 'unknown' || id === 'codex') {
    const pasted = formatImageDropPasteText(
      filePath,
      isWindowsAbsolutePathLike(filePath) ? 'windows' : 'posix'
    )
    return bracketImagePaste(pasted ?? filePath)
  }
  return bracketImagePaste(formatAgentImagePath(id, filePath))
}

export function buildImageAttachmentPayload(filePath, agent) {
  return `${buildTerminalImagePasteText(filePath, agent)} `
}

export function detectImageFormatFromBase64(contentBase64) {
  let buffer
  try {
    buffer = Buffer.from(contentBase64.slice(0, 64), 'base64')
  } catch {
    return null
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'png'
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg'
  }
  if (buffer.length >= 6) {
    const signature = buffer.subarray(0, 6).toString('latin1')
    if (signature === 'GIF87a' || signature === 'GIF89a') {
      return 'gif'
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'webp'
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'bmp'
  }
  return null
}

export function sanitizeImageFileName(rawName, format) {
  const normalizedFormat = format === 'jpeg' ? 'jpg' : format || 'jpg'
  const source = typeof rawName === 'string' ? rawName.replace(/^.*[\\/]/, '') : ''
  const dot = source.lastIndexOf('.')
  const rawStem = dot !== -1 ? source.slice(0, dot) : source
  const rawExt = dot !== -1 ? source.slice(dot).toLowerCase() : ''
  let stem = rawStem
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 60)
  if (!stem) {
    stem = 'imagem'
  }
  let extension = ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : `.${normalizedFormat}`
  const matchesFormat =
    normalizedFormat === 'jpg'
      ? extension === '.jpg' || extension === '.jpeg'
      : extension === `.${normalizedFormat}`
  if (!matchesFormat) {
    extension = `.${normalizedFormat}`
  }
  return `${stem}${extension}`
}
