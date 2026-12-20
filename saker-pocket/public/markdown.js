export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function renderInline(raw) {
  const parts = String(raw ?? '').split(/(`[^`\n]+`)/g)
  let html = ''
  for (const part of parts) {
    if (!part) {
      continue
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      html += `<code>${escapeHtml(part.slice(1, -1))}</code>`
      continue
    }
    let text = escapeHtml(part)
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>')
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>')
    text = text.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    )
    html += text
  }
  return html
}

function renderTextBlock(block) {
  const lines = block.replace(/^\n+|\n+$/g, '').split('\n')
  if (lines.length === 0 || (lines.length === 1 && !lines[0].trim())) {
    return ''
  }
  const html = []
  let paragraph = []
  let listType = null
  let listItems = []
  let quote = []

  const flushParagraph = () => {
    if (paragraph.length === 0) {
      return
    }
    html.push(`<p>${paragraph.map(renderInline).join('<br>')}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (!listType) {
      return
    }
    html.push(`<${listType}>${listItems.join('')}</${listType}>`)
    listType = null
    listItems = []
  }
  const flushQuote = () => {
    if (quote.length === 0) {
      return
    }
    html.push(`<blockquote>${quote.map(renderInline).join('<br>')}</blockquote>`)
    quote = []
  }
  const flushAll = () => {
    flushParagraph()
    flushList()
    flushQuote()
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (!trimmed) {
      flushAll()
      continue
    }
    if (trimmed.includes('|') && index + 1 < lines.length) {
      const headerCells = splitTableRow(trimmed)
      if (headerCells.length >= 1 && isTableSeparator(lines[index + 1], headerCells.length)) {
        flushAll()
        const headerHtml = headerCells.map((cell) => `<th>${renderInline(cell)}</th>`).join('')
        const bodyRows = []
        index += 2
        while (index < lines.length) {
          const rowLine = lines[index].trim()
          if (!rowLine || !rowLine.includes('|')) {
            break
          }
          const cells = splitTableRow(rowLine)
          const normalized = headerCells.map((_, cellIndex) => cells[cellIndex] ?? '')
          bodyRows.push(
            `<tr>${normalized.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`
          )
          index += 1
        }
        index -= 1
        html.push(
          `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headerHtml}</tr></thead><tbody>${bodyRows.join('')}</tbody></table></div>`
        )
        continue
      }
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      flushAll()
      const level = Math.min(4, heading[1].length)
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushAll()
      html.push('<hr>')
      continue
    }
    const quoteMatch = /^>\s?(.*)$/.exec(trimmed)
    if (quoteMatch) {
      flushParagraph()
      flushList()
      quote.push(quoteMatch[1])
      continue
    }
    const unordered = /^[-*+]\s+(.*)$/.exec(trimmed)
    const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed)
    if (unordered || ordered) {
      flushParagraph()
      flushQuote()
      const type = unordered ? 'ul' : 'ol'
      if (listType && listType !== type) {
        flushList()
      }
      if (!listType) {
        listType = type
        listItems = []
      }
      listItems.push(`<li>${renderInline((unordered || ordered)[1])}</li>`)
      continue
    }
    flushList()
    flushQuote()
    paragraph.push(trimmed)
  }
  flushAll()
  return html.join('')
}

function splitTableRow(line) {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1)
  }
  if (trimmed.endsWith('|')) {
    trimmed = trimmed.slice(0, -1)
  }
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line, expectedCells) {
  if (!line.includes('-') || !line.includes('|')) {
    return false
  }
  const cells = splitTableRow(line)
  return cells.length === expectedCells && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function renderCodeBlock(language, code) {
  const safeLanguage = escapeHtml(language)
  return `<pre class="md-code"><code${safeLanguage ? ` data-lang="${safeLanguage}"` : ''}>${escapeHtml(code)}</code></pre>`
}

export function renderMarkdown(source) {
  if (!source) {
    return ''
  }
  const text = String(source).replace(/\r\n/g, '\n')
  const parts = []
  let lastIndex = 0
  const fence = /```([^\n`]*)\n?([\s\S]*?)```/g
  let match = fence.exec(text)
  while (match) {
    if (match.index > lastIndex) {
      parts.push(renderTextBlock(text.slice(lastIndex, match.index)))
    }
    parts.push(renderCodeBlock((match[1] || '').trim(), match[2].replace(/\n$/, '')))
    lastIndex = fence.lastIndex
    match = fence.exec(text)
  }
  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex)
    const openIndex = tail.indexOf('```')
    if (openIndex === -1) {
      parts.push(renderTextBlock(tail))
    } else {
      if (openIndex > 0) {
        parts.push(renderTextBlock(tail.slice(0, openIndex)))
      }
      const rest = tail.slice(openIndex + 3)
      const newline = rest.indexOf('\n')
      parts.push(
        renderCodeBlock(
          newline === -1 ? rest.trim() : rest.slice(0, newline).trim(),
          newline === -1 ? '' : rest.slice(newline + 1).replace(/\n$/, '')
        )
      )
    }
  }
  return parts.join('')
}

const AGENT_LABELS = new Map([
  ['opencode', 'OC'],
  ['opencode2', 'OC'],
  ['codex', 'Codex'],
  ['claude', 'Claude'],
  ['cursor', 'Cursor'],
  ['gemini', 'Gemini'],
  ['amp', 'Amp'],
  ['copilot', 'Copilot'],
  ['droid', 'Droid'],
  ['grok', 'Grok'],
  ['kimi', 'Kimi'],
  ['qwen-code', 'Qwen'],
  ['terminal', 'Term']
])

const AGENT_NAMES = new Map([
  ['opencode', 'OpenCode'],
  ['opencode2', 'OpenCode'],
  ['codex', 'Codex'],
  ['claude', 'Claude'],
  ['cursor', 'Cursor'],
  ['gemini', 'Gemini'],
  ['amp', 'Amp'],
  ['copilot', 'Copilot'],
  ['droid', 'Droid'],
  ['grok', 'Grok'],
  ['kimi', 'Kimi'],
  ['qwen-code', 'Qwen'],
  ['terminal', 'Terminal']
])

export function agentLabel(agentType) {
  const key = String(agentType || 'terminal').toLowerCase()
  if (AGENT_LABELS.has(key)) {
    return AGENT_LABELS.get(key)
  }
  return key.slice(0, 2).toUpperCase()
}

export function agentName(agentType) {
  const key = String(agentType || 'terminal').toLowerCase()
  if (AGENT_NAMES.has(key)) {
    return AGENT_NAMES.get(key)
  }
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Terminal'
}

export function statusLabel(status, raw) {
  if (raw === 'blocked') {
    return 'Bloqueado'
  }
  if (raw === 'waiting') {
    return 'Aguardando'
  }
  switch (status) {
    case 'working':
      return 'Trabalhando'
    case 'done':
      return 'Concluído'
    case 'waiting':
      return 'Aguardando'
    default:
      return 'Ocioso'
  }
}

export function statusTone(status, raw) {
  if (raw === 'blocked' || raw === 'waiting') {
    return 'waiting'
  }
  if (status === 'working') {
    return 'working'
  }
  if (status === 'done') {
    return 'done'
  }
  if (status === 'waiting') {
    return 'waiting'
  }
  return 'idle'
}

export function formatClock(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return ''
  }
  try {
    return new Date(timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function formatRelative(timestamp, now = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return ''
  }
  const diff = Math.max(0, now - timestamp)
  if (diff < 45_000) {
    return 'agora'
  }
  const minutes = Math.round(diff / 60_000)
  if (minutes < 60) {
    return `há ${minutes} min`
  }
  const hours = Math.round(minutes / 60)
  if (hours < 24) {
    return `há ${hours} h`
  }
  const days = Math.round(hours / 24)
  if (days === 1) {
    return 'ontem'
  }
  if (days < 30) {
    return `há ${days} dias`
  }
  try {
    return new Date(timestamp).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  } catch {
    return ''
  }
}

export function formatElapsed(startedAt, now = Date.now()) {
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return ''
  }
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000))
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return `${minutes} min`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours} h`
  }
  return `${Math.floor(hours / 24)} d`
}

const DECORATION_ONLY =
  /^[\s\u2800-\u28FF■⬝▀▁▂▃▄▅▆▇█░▒▓│┃╹╻╺╸─━┄┅┈┉┊┋╭╮╰╯├┤┬┴┼═║╔╗╚╝╠╣╦╩╬+*\-_=~|/\\<>()[\]{}:;,.·⋅•]+$/u

export function activityTail(lines, max = 9) {
  const meaningful = []
  for (const raw of Array.isArray(lines) ? lines : []) {
    const line = String(raw ?? '').replace(/\s+$/u, '')
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    if (DECORATION_ONLY.test(trimmed)) {
      continue
    }
    meaningful.push(line.length > 240 ? `${line.slice(0, 240)}…` : line)
  }
  return meaningful.slice(-max)
}
