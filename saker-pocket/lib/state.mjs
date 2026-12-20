import { PocketError } from './pocket-error.mjs'
import { RuntimeUnavailableError } from './runtime-client.mjs'
import { HiddenTranscriptStore } from './hidden-transcript-store.mjs'
import { buildProjectsState, cleanScreenLines } from './projects-snapshot.mjs'
import { projectTranscriptPage } from './transcript-view.mjs'

const SCREEN_CACHE_MS = 650
const TRANSCRIPT_CACHE_MS = 1500
const HANDLE_PATTERN = /^[A-Za-z0-9_-]{1,160}$/
const ANSWERED_PROMPT_TTL_MS = 60_000

function describeRuntimeError(error) {
  if (error instanceof RuntimeUnavailableError) {
    return 'O Saker não está aberto neste PC ou está reiniciando.'
  }
  return error instanceof Error ? error.message : 'Não consegui falar com o Saker.'
}

export class SakerStateService {
  constructor(
    runtime,
    {
      log = () => {},
      now = () => Date.now(),
      hiddenStore = new HiddenTranscriptStore({ log })
    } = {}
  ) {
    this.runtime = runtime
    this.log = log
    this.now = now
    this.hiddenStore = hiddenStore
    this.cached = null
    this.refreshing = null
    this.lastProjects = []
    this.lastCounts = { projectCount: 0, sessionCount: 0 }
    this.screens = new Map()
    this.transcripts = new Map()
    this.transcriptSources = new Map()
    this.promptPlans = new Map()
    this.answeredPrompts = new Map()
  }

  async getState({ maxAgeMs = 850 } = {}) {
    const current = this.now()
    if (this.cached && current - this.cached.at < maxAgeMs) {
      return this.cached.value
    }
    if (this.refreshing) {
      return this.refreshing
    }
    this.refreshing = this.refresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  indexPromptPlans(projects) {
    const next = new Map()
    const nextTranscriptSources = new Map()
    for (const project of projects) {
      for (const session of project.sessions ?? []) {
        const plan = session.pendingPromptPlan ?? null
        if ('pendingPromptPlan' in session) {
          delete session.pendingPromptPlan
        }
        const transcriptSource = session.transcriptSource ?? null
        if ('transcriptSource' in session) {
          delete session.transcriptSource
        }
        if (transcriptSource) {
          nextTranscriptSources.set(session.handle, transcriptSource)
        }
        if (session.pendingPrompt && plan) {
          next.set(session.pendingPrompt.promptId, { handle: session.handle, plan })
        }
      }
    }
    this.promptPlans = next
    this.transcriptSources = nextTranscriptSources
  }

  applyAnsweredPrompts(projects) {
    const now = this.now()
    const presentHandles = new Set()
    for (const project of projects) {
      for (const session of project.sessions ?? []) {
        presentHandles.add(session.handle)
        const entry = this.answeredPrompts.get(session.handle)
        if (!entry) {
          continue
        }
        if (session.pendingPrompt && session.pendingPrompt.promptId === entry.promptId) {
          session.pendingPrompt = null
          continue
        }
        if (
          now - entry.at > ANSWERED_PROMPT_TTL_MS ||
          session.pendingPrompt?.promptId !== entry.promptId
        ) {
          this.answeredPrompts.delete(session.handle)
        }
      }
    }
    for (const [handle, entry] of this.answeredPrompts) {
      if (!presentHandles.has(handle) && now - entry.at > ANSWERED_PROMPT_TTL_MS) {
        this.answeredPrompts.delete(handle)
      }
    }
    for (const [promptId, entry] of this.promptPlans) {
      if (!presentHandles.has(entry.handle)) {
        this.promptPlans.delete(promptId)
      }
    }
  }

  async refresh() {
    const startedAt = this.now()
    try {
      const worktreesResult = await this.runtime.call('worktree.list', {})
      const reposResult = await this.runtime.call('repo.list', {})
      const snapshotsResult = await this.runtime.call('session.tabs.listAll', null)
      const terminalsResult = await this.runtime.call('terminal.list', {
        includeVisualLayouts: false,
        includePreview: true
      })
      const built = buildProjectsState({
        worktrees: worktreesResult?.worktrees ?? [],
        repos: reposResult?.repos ?? [],
        snapshots: snapshotsResult?.snapshots ?? [],
        terminals: terminalsResult?.terminals ?? []
      })
      this.indexPromptPlans(built.projects)
      this.applyAnsweredPrompts(built.projects)
      this.lastProjects = built.projects
      this.lastCounts = {
        projectCount: built.projectCount,
        sessionCount: built.sessionCount
      }
      const value = {
        connected: true,
        error: null,
        generatedAt: this.now(),
        projects: built.projects,
        projectCount: built.projectCount,
        sessionCount: built.sessionCount
      }
      this.cached = { at: this.now(), value }
      return value
    } catch (error) {
      this.runtime.dropConnection?.()
      this.log(`Saker indisponível: ${describeRuntimeError(error)}`)
      const value = {
        connected: false,
        error: describeRuntimeError(error),
        generatedAt: this.now(),
        projects: this.lastProjects,
        projectCount: this.lastCounts.projectCount,
        sessionCount: this.lastCounts.sessionCount,
        stale: this.lastProjects.length > 0,
        elapsedMs: this.now() - startedAt
      }
      this.cached = { at: this.now(), value }
      return value
    }
  }

  findSessionIn(state, handle) {
    for (const project of state.projects ?? []) {
      for (const session of project.sessions ?? []) {
        if (session.handle === handle) {
          return session
        }
      }
    }
    return null
  }

  async requireSession(handle) {
    if (!HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
    const state = await this.getState({ maxAgeMs: 500 })
    if (!state.connected) {
      throw new PocketError(
        503,
        'runtime_unavailable',
        state.error ?? 'O Saker não está acessível agora.'
      )
    }
    const session = this.findSessionIn(state, handle)
    if (!session) {
      throw new PocketError(404, 'chat_not_found', 'Esse chat não está mais aberto no Saker.')
    }
    return session
  }

  getPromptPlan(promptId) {
    return this.promptPlans.get(promptId) ?? null
  }

  recordPromptAnswered(handle, promptId) {
    this.answeredPrompts.set(handle, { promptId, at: this.now() })
    this.cached = null
  }

  invalidateState() {
    this.cached = null
  }

  async getTranscript(handle, { limit = 40, beforeOffset } = {}) {
    if (!HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
    const current = this.now()
    const key = `${handle}|${limit}|${beforeOffset ?? ''}`
    const cached = this.transcripts.get(key)
    if (cached && current - cached.at < TRANSCRIPT_CACHE_MS) {
      return cached.promise
    }
    const promise = this.readTranscript(handle, { limit, beforeOffset })
    this.transcripts.set(key, { at: current, promise })
    try {
      return await promise
    } catch (error) {
      const latest = this.transcripts.get(key)
      if (latest?.promise === promise) {
        this.transcripts.delete(key)
      }
      throw error
    } finally {
      if (this.transcripts.size > 96) {
        const cutoff = this.now() - 10 * 60 * 1000
        for (const [entryKey, entry] of this.transcripts) {
          if (entry.at < cutoff) {
            this.transcripts.delete(entryKey)
          }
        }
      }
    }
  }

  async readTranscript(handle, { limit = 40, beforeOffset } = {}) {
    try {
      await this.requireSession(handle)
      const source = this.transcriptSources.get(handle) ?? null
      if (!source) {
        return {
          handle,
          available: false,
          reason: 'no_transcript_identity',
          messages: [],
          hasMore: false,
          beforeOffset: null,
          updatedAt: this.now()
        }
      }
      const result = await this.runtime.call(
        'nativeChat.readSession',
        {
          agent: source.agent,
          sessionId: source.sessionId,
          limit,
          capabilities: { transcriptPending: 1, transcriptSourceOrder: 1 },
          ...(source.transcriptPath ? { transcriptPath: source.transcriptPath } : {}),
          ...(beforeOffset !== undefined ? { beforeOffset } : {})
        },
        { timeoutMs: 18000 }
      )
      const page = projectTranscriptPage(result)
      const hidden = this.hiddenStore.hiddenFor(handle)
      if (hidden.size > 0 && page.available) {
        page.messages = page.messages.filter((message) => !hidden.has(message.id))
      }
      return {
        handle,
        ...page,
        hiddenCount: hidden.size,
        updatedAt: this.now()
      }
    } catch (error) {
      if (error instanceof PocketError) {
        throw error
      }
      if (error instanceof RuntimeUnavailableError || error?.code === 'runtime_unavailable') {
        throw new PocketError(
          503,
          'runtime_unavailable',
          'Não consegui falar com o Saker neste PC.'
        )
      }
      const message = error instanceof Error ? error.message : String(error)
      return {
        handle,
        available: false,
        reason: message.slice(0, 200),
        messages: [],
        hasMore: false,
        beforeOffset: null,
        updatedAt: this.now()
      }
    }
  }

  hideTranscriptMessage(handle, messageId) {
    if (!HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
    const result = this.hiddenStore.hide(handle, messageId)
    for (const key of this.transcripts.keys()) {
      if (key.startsWith(`${handle}|`)) {
        this.transcripts.delete(key)
      }
    }
    return {
      handle,
      messageId: result.messageId,
      alreadyHidden: result.alreadyHidden,
      hiddenCount: result.count
    }
  }

  async getScreen(handle) {
    if (!HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
    const current = this.now()
    const cached = this.screens.get(handle)
    if (cached && current - cached.at < SCREEN_CACHE_MS) {
      return cached.promise
    }
    const promise = this.readScreen(handle)
    this.screens.set(handle, { at: current, promise })
    try {
      return await promise
    } catch (error) {
      const latest = this.screens.get(handle)
      if (latest?.promise === promise) {
        this.screens.delete(handle)
      }
      throw error
    }
  }

  async readScreen(handle) {
    try {
      const result = await this.runtime.call('terminal.read', {
        terminal: handle,
        screen: true,
        limit: 300
      })
      const terminal = result?.terminal
      if (!terminal) {
        throw new PocketError(404, 'chat_not_found', 'Esse chat não está mais aberto no Saker.')
      }
      const lines = cleanScreenLines(terminal.tail)
      return {
        handle,
        status: terminal.status ?? 'unknown',
        source: terminal.source ?? 'screen',
        lines,
        truncated: terminal.truncated === true,
        updatedAt: this.now()
      }
    } catch (error) {
      if (error instanceof PocketError) {
        throw error
      }
      if (error instanceof RuntimeUnavailableError || error?.code === 'runtime_unavailable') {
        throw new PocketError(
          503,
          'runtime_unavailable',
          'Não consegui falar com o Saker neste PC.'
        )
      }
      const message = error instanceof Error ? error.message : String(error)
      if (/stale|not.?found|unknown terminal|handle/i.test(message)) {
        throw new PocketError(404, 'chat_not_found', 'Esse chat não está mais aberto no Saker.')
      }
      throw new PocketError(502, 'screen_failed', `Não consegui ler a tela do chat: ${message}`)
    } finally {
      if (this.screens.size > 64) {
        const cutoff = this.now() - 10 * 60 * 1000
        for (const [key, entry] of this.screens) {
          if (entry.at < cutoff) {
            this.screens.delete(key)
          }
        }
      }
    }
  }
}
