import { createHash } from 'node:crypto'

const ESC = '\x1b'
const ASK_ENTER = '\r'
const ASK_NEXT_TAB = '\x1b[C'
const ASK_PREVIOUS_ROW = '\x1b[A'
const ASK_NEXT_ROW = '\x1b[B'
const ASK_NOTES = '\t'
const CODEX_ASYNC_QUESTION_TOOL = 'request_user_input_async'
function isMenuKeys(value) {
  if (typeof value !== 'string' || !value.endsWith('\r')) {
    return false
  }
  const body = value.slice(0, -1)
  let index = 0
  while (index < body.length) {
    if (
      body[index] !== ESC ||
      body[index + 1] !== '[' ||
      (body[index + 2] !== 'A' && body[index + 2] !== 'B')
    ) {
      return false
    }
    index += 3
  }
  return true
}
const STARTUP_MENU_LABEL_MAX = 300
const STARTUP_MENU_CHOICES_MAX = 9
const MAX_OTHER_ANSWER_CHARS = 4000

export class PromptInputError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PromptInputError'
    this.code = code
  }
}

export function resolveTranscriptAgent(agent) {
  if (agent === 'claude' || agent === 'openclaude') {
    return 'claude'
  }
  if (agent === 'opencode' || agent === 'opencode2' || agent === 'zcode') {
    return 'opencode'
  }
  if (agent === 'codex' || agent === 'grok' || agent === 'omp') {
    return agent
  }
  return null
}

export function shouldStepAskAnswer(agent) {
  const transcriptAgent = resolveTranscriptAgent(agent)
  return (
    transcriptAgent === 'claude' || transcriptAgent === 'codex' || transcriptAgent === 'opencode'
  )
}

export function nativeChatApprovalAcceptKey(agent) {
  return resolveTranscriptAgent(agent) === 'opencode' ? '\r' : '1'
}

function parseOptionPreview(option) {
  return option &&
    typeof option === 'object' &&
    'preview' in option &&
    typeof option.preview === 'string' &&
    /\S/.test(option.preview)
    ? option.preview
    : null
}

function parseOptions(rawOptions, multiSelect) {
  if (!Array.isArray(rawOptions)) {
    return []
  }
  const options = []
  for (const option of rawOptions) {
    if (typeof option === 'string') {
      options.push({ label: option })
      continue
    }
    if (
      option &&
      typeof option === 'object' &&
      'label' in option &&
      typeof option.label === 'string'
    ) {
      const preview = multiSelect ? null : parseOptionPreview(option)
      options.push({
        label: option.label,
        ...('description' in option && typeof option.description === 'string'
          ? { description: option.description }
          : {}),
        ...(preview ? { preview } : {})
      })
    }
  }
  return options
}

function parseCanonicalQuestionsInput(input) {
  if (!input || typeof input !== 'object' || !('questions' in input)) {
    return null
  }
  const rawQuestions = input.questions
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return null
  }
  const questions = []
  for (const raw of rawQuestions) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const question = 'question' in raw && typeof raw.question === 'string' ? raw.question : ''
    const rawOptions = 'options' in raw ? raw.options : undefined
    const multiSelect =
      'multiSelect' in raw
        ? raw.multiSelect === true
        : ('multiple' in raw && raw.multiple === true) || ('multi' in raw && raw.multi === true)
    const options = parseOptions(rawOptions, multiSelect)
    if (question || options.length > 0) {
      const hasPreviews = !multiSelect && options.some((option) => Boolean(option.preview))
      questions.push({
        question,
        ...('header' in raw && typeof raw.header === 'string' ? { header: raw.header } : {}),
        multiSelect,
        options,
        ...(hasPreviews ? { hasPreviews: true } : {})
      })
    }
  }
  return questions.length > 0 ? { questions } : null
}

function parseCodexAsyncQuestionsInput(input) {
  if (!input || typeof input !== 'object' || !('questions' in input)) {
    return null
  }
  const rawQuestions = Array.isArray(input.questions) ? input.questions : []
  const questions = []
  for (const raw of rawQuestions) {
    if (raw && typeof raw === 'object' && 'title' in raw && typeof raw.title === 'string') {
      const options = []
      if ('options' in raw && Array.isArray(raw.options)) {
        for (const label of raw.options) {
          if (typeof label === 'string') {
            options.push({ label })
          }
        }
      }
      questions.push({
        question: raw.title,
        multiSelect: false,
        options
      })
    }
  }
  return questions.length > 0 ? { questions, replyAsMessage: true } : null
}

function parseToolInput(toolName, input) {
  if (toolName === CODEX_ASYNC_QUESTION_TOOL) {
    return parseCodexAsyncQuestionsInput(input) ?? parseCanonicalQuestionsInput(input)
  }
  return parseCanonicalQuestionsInput(input)
}

export function parseAskFromStatus(interactivePrompt, toolName) {
  if (!interactivePrompt) {
    return null
  }
  try {
    return parseToolInput(toolName, JSON.parse(interactivePrompt))
  } catch {
    return null
  }
}

function readEnvelopeField(interactivePrompt, key) {
  if (!interactivePrompt) {
    return null
  }
  let parsed
  try {
    parsed = JSON.parse(interactivePrompt)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }
  const field = Object.entries(parsed).find(([name]) => name === key)?.[1]
  return typeof field === 'object' && field !== null ? field : null
}

function parseApprovalFromStatus(interactivePrompt, agent) {
  const folderTrust = readEnvelopeField(interactivePrompt, 'folderTrust')
  if (folderTrust) {
    let exitSend = ESC
    let trustSend = null
    if ('trustSend' in folderTrust) {
      const rawTrust = folderTrust.trustSend
      if (typeof rawTrust !== 'string' || !isMenuKeys(rawTrust)) {
        return null
      }
      trustSend = rawTrust
    }
    const sends = new Map()
    const options = []
    if (trustSend !== null) {
      sends.set('trust', trustSend)
      options.push({ id: 'trust', label: 'Confiar na pasta' })
    }
    sends.set('exit', exitSend)
    options.push({ id: 'exit', label: 'Sair' })
    return {
      title: 'Confiar nesta pasta?',
      subtitle: 'O agente pergunta antes de ler, editar e rodar arquivos nesta pasta.',
      detail: null,
      tool: null,
      options,
      sends
    }
  }

  const startupMenu = readEnvelopeField(interactivePrompt, 'startupMenu')
  if (startupMenu) {
    if (!('choices' in startupMenu) || !Array.isArray(startupMenu.choices)) {
      return null
    }
    const choices = []
    for (const choice of startupMenu.choices.slice(0, STARTUP_MENU_CHOICES_MAX)) {
      const label = choice?.label
      const send = choice?.send
      if (
        typeof label !== 'string' ||
        label.length === 0 ||
        label.length > STARTUP_MENU_LABEL_MAX ||
        typeof send !== 'string' ||
        (send !== ESC && !isMenuKeys(send))
      ) {
        return null
      }
      choices.push({ label, send })
    }
    if (choices.length === 0) {
      return null
    }
    const sends = new Map()
    choices.forEach((choice, index) => sends.set(`choice-${index}`, choice.send))
    return {
      title: 'Escolha uma opção para continuar',
      subtitle:
        'description' in startupMenu &&
        typeof startupMenu.description === 'string' &&
        startupMenu.description.length > 0
          ? startupMenu.description.slice(0, 4000)
          : null,
      detail: null,
      tool: null,
      options: choices.map((choice, index) => ({
        id: `choice-${index}`,
        label: choice.label
      })),
      sends
    }
  }

  const approval = readEnvelopeField(interactivePrompt, 'approval')
  if (!approval || !('tool' in approval)) {
    return null
  }
  const tool = approval.tool
  if (typeof tool !== 'string' || tool.length === 0) {
    return null
  }
  const summary =
    'summary' in approval && typeof approval.summary === 'string' && approval.summary.length > 0
      ? approval.summary
      : null
  const sends = new Map([
    ['allow', nativeChatApprovalAcceptKey(agent)],
    ['deny', ESC]
  ])
  return {
    title: `Permitir ${tool}?`,
    subtitle: summary,
    detail: null,
    tool,
    options: [
      { id: 'allow', label: 'Permitir' },
      { id: 'deny', label: 'Recusar' }
    ],
    sends
  }
}

function promptIdentity({
  agentType,
  paneKey,
  stateStartedAt,
  interactivePrompt,
  toolName,
  providerSession
}) {
  const facts = [
    typeof agentType === 'string' ? agentType : '',
    typeof paneKey === 'string' ? paneKey : '',
    Number.isFinite(stateStartedAt) ? stateStartedAt : '',
    interactivePrompt ?? '',
    typeof toolName === 'string' ? toolName : '',
    providerSession?.id ?? ''
  ]
  return `p_${createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 20)}`
}

function publicQuestions(ask) {
  return ask.questions.map((question) => ({
    question: question.question,
    ...(question.header ? { header: question.header } : {}),
    multiSelect: question.multiSelect === true,
    options: question.options.map((option) => ({
      label: option.label,
      ...(option.description ? { description: option.description } : {}),
      ...(option.preview ? { preview: option.preview } : {})
    }))
  }))
}

/** Builds the phone-safe prompt card and the private answer plan from one status row. */
export function buildPendingPrompt(args) {
  const { agentType, paneKey, stateStartedAt, interactivePrompt, toolName, providerSession } = args
  if (typeof interactivePrompt !== 'string' || interactivePrompt.length === 0) {
    return null
  }
  const agent = typeof agentType === 'string' ? agentType : ''
  const promptId = promptIdentity({
    agentType,
    paneKey,
    stateStartedAt,
    interactivePrompt,
    toolName,
    providerSession
  })
  const ask = parseAskFromStatus(interactivePrompt, toolName)
  if (ask) {
    const replyAsMessage = ask.replyAsMessage === true
    const stepped = !replyAsMessage && shouldStepAskAnswer(agent)
    const mode = stepped
      ? resolveTranscriptAgent(agent) === 'codex'
        ? 'codex-keys'
        : 'ask-keys'
      : 'message'
    const questions = publicQuestions(ask)
    return {
      prompt: {
        promptId,
        kind: 'question',
        title: questions[0]?.question || 'O agente fez uma pergunta',
        subtitle: questions[0]?.header || null,
        questions,
        replyAsMessage,
        allowOther: true
      },
      plan: {
        kind: 'question',
        mode,
        ask,
        replyAsMessage
      }
    }
  }
  const approval = parseApprovalFromStatus(interactivePrompt, agent)
  if (approval) {
    return {
      prompt: {
        promptId,
        kind: 'approval',
        title: approval.title,
        subtitle: approval.subtitle,
        detail: approval.detail,
        tool: approval.tool,
        options: approval.options
      },
      plan: {
        kind: 'approval',
        sends: approval.sends
      }
    }
  }
  return null
}

function isAnswered(selection) {
  return (selection?.indices?.length ?? 0) > 0 || (selection?.other ?? '').trim().length > 0
}

function answerLabels(question, selection) {
  const labels = (selection?.indices ?? [])
    .map((index) => question.options[index]?.label ?? '')
    .filter((label) => label.length > 0)
  const other = (selection?.other ?? '').trim()
  return other ? [...labels, other] : labels
}

export function normalizeSelections(ask, rawSelections) {
  if (!Array.isArray(rawSelections)) {
    throw new PromptInputError('invalid_answer', 'Resposta inválida.')
  }
  const selections = ask.questions.map((question, questionIndex) => {
    const raw = rawSelections[questionIndex]
    if (raw === undefined || raw === null) {
      return { indices: [], other: '' }
    }
    if (typeof raw !== 'object') {
      throw new PromptInputError('invalid_answer', 'Resposta inválida.')
    }
    const rawIndices = Array.isArray(raw.indices) ? raw.indices : []
    const indices = []
    for (const value of rawIndices) {
      if (!Number.isInteger(value) || value < 0 || value >= question.options.length) {
        throw new PromptInputError('option_not_offered', 'Uma das opções escolhidas não existe.')
      }
      if (!indices.includes(value)) {
        indices.push(value)
      }
    }
    if (!question.multiSelect && indices.length > 1) {
      indices.splice(1)
    }
    if (question.multiSelect) {
      indices.sort((a, b) => a - b)
    }
    if (typeof raw.other === 'string' && raw.other.length > MAX_OTHER_ANSWER_CHARS) {
      throw new PromptInputError('answer_too_long', 'A resposta digitada é longa demais.')
    }
    return {
      indices,
      other: typeof raw.other === 'string' ? raw.other.trim() : ''
    }
  })
  if (!selections.some(isAnswered)) {
    throw new PromptInputError('empty_answer', 'Escolha uma opção ou escreva uma resposta.')
  }
  return selections
}

export function formatAskAnswerMessage(ask, selections) {
  if (ask.replyAsMessage) {
    return ask.questions
      .flatMap((question, index) => {
        const answer = answerLabels(question, selections[index]).join(', ')
        if (!answer) {
          return []
        }
        const quote = `> ${question.question.replaceAll(/[\r\n]+/g, ' ')}\n\n`
        return [`${quote}${answer}`]
      })
      .join('\n\n')
  }
  return ask.questions
    .map((question, index) => answerLabels(question, selections[index]).join(', '))
    .join('\n')
}

export function buildAskAnswerGroups(ask, selections) {
  const questions = ask.questions
  const multiQuestion = questions.length > 1
  const groups = []
  questions.forEach((question, questionIndex) => {
    const selection = selections[questionIndex]
    const other = (selection?.other ?? '').trim()
    const typeSomething = String(question.options.length + 1)
    if (question.hasPreviews && (other || (selection?.indices?.length ?? 0) > 0)) {
      const index = selection?.indices?.[0]
      if (index === 0 && other && question.options.length > 1) {
        groups.push({ raw: '2' }, { raw: '1' })
      } else if (index !== undefined) {
        groups.push({ raw: String(index + 1) })
      }
      if (other) {
        groups.push({ raw: ASK_NOTES }, { text: other })
      }
      groups.push({ raw: ASK_ENTER })
    } else if (question.multiSelect) {
      for (const index of selection?.indices ?? []) {
        groups.push({ raw: String(index + 1) })
      }
      if (other) {
        groups.push({ raw: typeSomething }, { text: other }, { raw: ASK_ENTER })
      }
      groups.push({ raw: ASK_NEXT_TAB })
    } else if (other) {
      groups.push(
        { raw: typeSomething },
        { text: answerLabels(question, selection).join(', ') },
        { raw: ASK_ENTER }
      )
    } else if ((selection?.indices?.length ?? 0) > 0) {
      groups.push({ raw: String(selection.indices[0] + 1) })
    } else if (multiQuestion) {
      groups.push({ raw: ASK_NEXT_TAB })
    }
  })
  const endsOnSubmitTab =
    multiQuestion || (questions.length === 1 && questions[0]?.multiSelect === true)
  if (endsOnSubmitTab && groups.length > 0) {
    groups.push({ raw: ASK_ENTER })
  }
  return groups
}

export function buildCodexAskAnswerGroups(ask, selections) {
  const groups = []
  let hasUnanswered = false
  ask.questions.forEach((question, questionIndex) => {
    const selection = selections[questionIndex]
    const selectedIndex = selection?.indices?.[0]
    const note = (selection?.other ?? '').trim()
    if (note) {
      const targetIndex = selectedIndex ?? question.options.length
      const rowCount = question.options.length + 1
      const nextSteps = targetIndex
      const previousSteps = rowCount - targetIndex
      const usePrevious = previousSteps < nextSteps
      const navigationKey = usePrevious ? ASK_PREVIOUS_ROW : ASK_NEXT_ROW
      const navigationSteps = usePrevious ? previousSteps : nextSteps
      for (let index = 0; index < navigationSteps; index += 1) {
        groups.push({ raw: navigationKey })
      }
      groups.push({ raw: ASK_NOTES }, { text: note }, { raw: ASK_ENTER })
      return
    }
    if (selectedIndex !== undefined) {
      groups.push({ raw: String(selectedIndex + 1) })
      return
    }
    hasUnanswered = true
    groups.push({ raw: '\x7f' })
    if (questionIndex < ask.questions.length - 1) {
      groups.push({ raw: ASK_NEXT_TAB })
    } else {
      groups.push({ raw: ASK_ENTER })
    }
  })
  if (hasUnanswered) {
    groups.push({ raw: ASK_ENTER })
  }
  return groups
}

export function answerGroupBytes(group) {
  if ('raw' in group) {
    return group.raw
  }
  const text = group.text
  const sanitized = text.split(ESC).join('\u241b')
  if (/[\r\n]/.test(text) || Buffer.byteLength(sanitized, 'utf8') > 512) {
    const normalized = text.replace(/\r?\n/g, '\r').split(ESC).join('\u241b')
    return `\x1b[200~${normalized}\x1b[201~`
  }
  return sanitized
}
