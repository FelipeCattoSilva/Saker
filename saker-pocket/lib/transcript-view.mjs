const MAX_ASSISTANT_TEXT = 8000
const MAX_REASONING_TEXT = 3000
const MAX_SYSTEM_TEXT = 1000
const MAX_TOOL_INPUT = 2000
const MAX_TOOL_PREVIEW = 240
const MAX_TOOL_OUTPUT = 1500

function clampText(value, max) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  if (text.length <= max) {
    return text
  }
  return `${text.slice(0, max)}…`
}

function collapseWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim()
}

function parseToolInput(input) {
  if (typeof input !== 'string') {
    return input
  }
  const trimmed = input.trim()
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return input
    }
  }
  return input
}

function toolInputText(input) {
  const parsed = parseToolInput(input)
  if (typeof parsed === 'string') {
    return parsed
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const keys = [
      'command',
      'cmd',
      'filePath',
      'file_path',
      'path',
      'pattern',
      'query',
      'url',
      'description',
      'title',
      'prompt',
      'cell_id',
      'text'
    ]
    for (const key of keys) {
      const value = parsed[key]
      if (typeof value === 'string' && value.length > 0) {
        return value
      }
    }
    try {
      return JSON.stringify(parsed) ?? ''
    } catch {
      return ''
    }
  }
  if (parsed === undefined || parsed === null) {
    return ''
  }
  try {
    return typeof parsed === 'string' ? parsed : (JSON.stringify(parsed) ?? '')
  } catch {
    return ''
  }
}

function projectTextBlock(block, role) {
  const raw = typeof block.text === 'string' ? block.text : ''
  if (!raw.trim()) {
    return null
  }
  const max =
    role === 'reasoning'
      ? MAX_REASONING_TEXT
      : role === 'system'
        ? MAX_SYSTEM_TEXT
        : MAX_ASSISTANT_TEXT
  const out = { type: 'text', text: clampText(raw, max) }
  if (typeof block.tone === 'string' && block.tone.length > 0 && block.tone.length <= 40) {
    out.tone = block.tone
  }
  if (
    typeof block.presentation === 'string' &&
    block.presentation.length > 0 &&
    block.presentation.length <= 60
  ) {
    out.presentation = block.presentation
  }
  if (block.forkedFrom) {
    out.forkedFrom = true
  }
  return out
}

function projectToolCall(block) {
  const name =
    typeof block.name === 'string' && block.name.trim().length > 0
      ? block.name.trim().slice(0, 60)
      : 'tool'
  const inputText = clampText(toolInputText(block.input), MAX_TOOL_INPUT)
  return {
    type: 'tool-call',
    name,
    ...(typeof block.callId === 'string' && block.callId.length > 0
      ? { callId: block.callId.slice(0, 200) }
      : {}),
    inputText,
    inputPreview: collapseWhitespace(inputText).slice(0, MAX_TOOL_PREVIEW)
  }
}

function projectToolResult(block) {
  const raw = typeof block.output === 'string' ? block.output : String(block.output ?? '')
  return {
    type: 'tool-result',
    output: clampText(raw, MAX_TOOL_OUTPUT),
    ...(block.isError === true ? { isError: true } : {}),
    ...(typeof block.callId === 'string' && block.callId.length > 0
      ? { callId: block.callId.slice(0, 200) }
      : {})
  }
}

function projectSubagent(agent) {
  if (!agent || typeof agent !== 'object') {
    return null
  }
  return {
    label:
      typeof agent.label === 'string' && agent.label.trim().length > 0
        ? agent.label.slice(0, 120)
        : 'Subagente',
    state:
      typeof agent.state === 'string' && agent.state.length > 0 ? agent.state.slice(0, 30) : 'idle',
    ...(typeof agent.model === 'string' && agent.model ? { model: agent.model.slice(0, 80) } : {}),
    ...(typeof agent.tokens === 'number' && Number.isFinite(agent.tokens)
      ? { tokens: Math.round(agent.tokens) }
      : {}),
    ...(agent.operation && typeof agent.operation === 'object'
      ? {
          operation: {
            toolName:
              typeof agent.operation.toolName === 'string' && agent.operation.toolName
                ? agent.operation.toolName.slice(0, 60)
                : 'tool',
            ...(typeof agent.operation.input === 'string' && agent.operation.input
              ? { input: collapseWhitespace(agent.operation.input).slice(0, 140) }
              : {})
          }
        }
      : {})
  }
}

function projectBlock(block, role) {
  if (!block || typeof block !== 'object') {
    return null
  }
  switch (block.type) {
    case 'text':
      return projectTextBlock(block, role)
    case 'tool-call':
      return projectToolCall(block)
    case 'tool-result':
      return projectToolResult(block)
    case 'image-ref':
      return {
        type: 'image-ref',
        alt:
          typeof block.alt === 'string' && block.alt.trim().length > 0
            ? block.alt.trim().slice(0, 120)
            : 'Imagem anexada'
      }
    case 'subagent-group': {
      const agents = Array.isArray(block.agents)
        ? block.agents.slice(0, 12).map(projectSubagent).filter(Boolean)
        : []
      return agents.length > 0 ? { type: 'subagent-group', agents } : null
    }
    case 'subagent': {
      const agent = projectSubagent(block)
      return agent ? { type: 'subagent', ...agent } : null
    }
    case 'background-task':
      return {
        type: 'background-task',
        label:
          typeof block.label === 'string' && block.label.trim().length > 0
            ? block.label.slice(0, 160)
            : 'Tarefa em segundo plano',
        state:
          typeof block.state === 'string' && block.state.length > 0
            ? block.state.slice(0, 30)
            : 'unknown',
        ...(typeof block.summary === 'string' && block.summary
          ? { summary: clampText(block.summary, 160) }
          : {})
      }
    default:
      return null
  }
}

function projectMessage(message) {
  if (!message || typeof message !== 'object' || typeof message.id !== 'string') {
    return null
  }
  const role = typeof message.role === 'string' ? message.role : 'assistant'
  const blocks = []
  for (const block of Array.isArray(message.blocks) ? message.blocks : []) {
    const projected = projectBlock(block, role)
    if (projected) {
      blocks.push(projected)
    }
  }
  if (blocks.length === 0) {
    return null
  }
  return {
    id: message.id.slice(0, 300),
    role,
    timestamp: Number.isFinite(message.timestamp) ? message.timestamp : null,
    blocks
  }
}

export function projectTranscriptPage(result) {
  if (!result || typeof result !== 'object') {
    return {
      available: false,
      reason: 'invalid_transcript',
      messages: [],
      hasMore: false,
      beforeOffset: null
    }
  }
  if (typeof result.error === 'string' && result.error.length > 0) {
    return {
      available: false,
      reason: result.error.slice(0, 200),
      messages: [],
      hasMore: false,
      beforeOffset: null
    }
  }
  if (!Array.isArray(result.messages)) {
    return {
      available: false,
      reason: 'invalid_transcript',
      messages: [],
      hasMore: false,
      beforeOffset: null
    }
  }
  const messages = []
  for (const message of result.messages) {
    const projected = projectMessage(message)
    if (projected) {
      messages.push(projected)
    }
  }
  return {
    available: true,
    messages,
    hasMore: result.hasMore === true,
    beforeOffset: Number.isInteger(result.beforeOffset) ? result.beforeOffset : null,
    ...(result.pending === true ? { pending: true } : {})
  }
}
