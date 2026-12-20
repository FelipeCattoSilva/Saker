import { basename } from 'node:path'
import { buildPendingPrompt } from './pending-prompt.mjs'

const COLOR_PATTERN = /^#[0-9a-fA-F]{3,8}$/

function normalizeStatus(raw) {
  if (raw === 'working') {
    return 'working'
  }
  if (raw === 'done') {
    return 'done'
  }
  if (raw === 'blocked' || raw === 'waiting') {
    return 'waiting'
  }
  return 'idle'
}

function cleanText(value) {
  if (typeof value !== 'string') {
    return ''
  }
  return value.replace(/\r\n/g, '\n').trim()
}

function normalizeHistory(agentStatus, currentPrompt, currentStatus) {
  const entries = []
  const history = Array.isArray(agentStatus?.stateHistory) ? agentStatus.stateHistory : []
  for (const entry of history) {
    const prompt = cleanText(entry?.prompt)
    if (!prompt) {
      continue
    }
    const state = entry.state === 'done' ? 'done' : normalizeStatus(entry.state)
    const at = Number.isFinite(entry.startedAt)
      ? entry.startedAt
      : Number.isFinite(entry.observedAt)
        ? entry.observedAt
        : null
    const last = entries.at(-1)
    if (last && last.prompt === prompt) {
      last.state = state
      if (state === 'done' && at !== null) {
        last.endedAt = at
      }
      continue
    }
    entries.push({
      prompt,
      state,
      startedAt: state === 'working' ? at : null,
      endedAt: state === 'done' ? at : null
    })
  }
  if (currentPrompt) {
    const last = entries.at(-1)
    const startedAt = Number.isFinite(agentStatus?.stateStartedAt)
      ? agentStatus.stateStartedAt
      : Number.isFinite(agentStatus?.firstStateStartedAt)
        ? agentStatus.firstStateStartedAt
        : null
    const endedAt = Number.isFinite(agentStatus?.turnEndedAt)
      ? agentStatus.turnEndedAt
      : Number.isFinite(agentStatus?.updatedAt)
        ? agentStatus.updatedAt
        : null
    if (last && last.prompt === currentPrompt) {
      last.state = currentStatus
      if (currentStatus === 'working') {
        last.startedAt = startedAt ?? last.startedAt
        last.endedAt = null
      } else if (currentStatus !== 'idle') {
        last.endedAt = endedAt ?? last.endedAt
      }
    } else {
      entries.push({
        prompt: currentPrompt,
        state: currentStatus,
        startedAt: currentStatus === 'working' ? startedAt : null,
        endedAt: currentStatus !== 'idle' && currentStatus !== 'working' ? endedAt : null
      })
    }
  }
  return entries
}

function buildSession({ tab, terminal, worktreeId, projectName, worktreePath, branch }) {
  const agentStatus =
    tab?.agentStatus && typeof tab.agentStatus === 'object' ? tab.agentStatus : null
  const handle =
    agentStatus?.terminalHandle ||
    (typeof tab?.terminal === 'string' ? tab.terminal : null) ||
    terminal?.handle ||
    null
  if (!handle) {
    return null
  }
  const rawStatus = typeof agentStatus?.state === 'string' ? agentStatus.state : null
  const status = normalizeStatus(rawStatus)
  const title =
    cleanText(tab?.customTitle) ||
    cleanText(tab?.title) ||
    cleanText(tab?.aiVaultTitle?.title) ||
    cleanText(terminal?.title) ||
    'Sessão sem título'
  const prompt = cleanText(agentStatus?.prompt)
  const agentType =
    cleanText(agentStatus?.agentType) ||
    cleanText(terminal?.agentIdentity) ||
    (tab?.aiVaultTitle?.agent ? cleanText(tab.aiVaultTitle.agent) : '') ||
    'terminal'
  const lastAssistantMessage =
    cleanText(agentStatus?.lastCompletedAssistantMessage) ||
    cleanText(agentStatus?.lastAssistantMessage) ||
    null
  const providerSession =
    agentStatus?.providerSession && typeof agentStatus.providerSession === 'object'
      ? agentStatus.providerSession
      : null
  const transcriptSource =
    providerSession && typeof providerSession.id === 'string' && providerSession.id.length > 0
      ? {
          agent: agentType,
          sessionId: providerSession.id,
          ...(typeof providerSession.transcriptPath === 'string' && providerSession.transcriptPath
            ? { transcriptPath: providerSession.transcriptPath }
            : {})
        }
      : null
  const updatedAt = [
    agentStatus?.updatedAt,
    agentStatus?.evidenceObservedAt,
    terminal?.lastOutputAt
  ]
    .filter((value) => Number.isFinite(value) && value > 0)
    .reduce((max, value) => Math.max(max, value), 0)
  const history = normalizeHistory(agentStatus, prompt, status)
  const interactivePrompt =
    typeof agentStatus?.interactivePrompt === 'string' ? agentStatus.interactivePrompt : null
  const pendingPromptResult =
    (rawStatus === 'blocked' || rawStatus === 'waiting') && interactivePrompt
      ? buildPendingPrompt({
          agentType,
          paneKey:
            (typeof agentStatus?.paneKey === 'string' && agentStatus.paneKey) ||
            `${tab?.parentTabId ?? ''}:${tab?.leafId ?? ''}`,
          stateStartedAt: agentStatus?.stateStartedAt,
          interactivePrompt,
          toolName: agentStatus?.toolName,
          providerSession: agentStatus?.providerSession
        })
      : null
  return {
    id: String(tab?.id ?? `term:${handle}`),
    handle,
    title,
    agentType,
    model: cleanText(agentStatus?.model) || null,
    status,
    statusRaw: rawStatus,
    prompt: prompt || null,
    updatedAt,
    stateStartedAt: Number.isFinite(agentStatus?.stateStartedAt)
      ? agentStatus.stateStartedAt
      : null,
    firstStateStartedAt: Number.isFinite(agentStatus?.firstStateStartedAt)
      ? agentStatus.firstStateStartedAt
      : null,
    lastAssistantMessage,
    history,
    pendingPrompt: pendingPromptResult?.prompt ?? null,
    pendingPromptPlan: pendingPromptResult?.plan ?? null,
    transcriptSource,
    connected: terminal ? terminal.connected !== false : true,
    writable: terminal ? terminal.writable !== false : true,
    terminalStatus: terminal?.status === 'exited' ? 'exited' : 'running',
    preview: cleanText(terminal?.preview).slice(0, 240),
    worktreeId,
    projectName,
    projectPath: worktreePath,
    branch: cleanText(branch) || null,
    isActive: tab?.isActive === true
  }
}

function repoDisplayName(repo) {
  return cleanText(repo?.displayName) || cleanText(repo?.name) || null
}

export function buildProjectsState({ worktrees, repos, snapshots, terminals }) {
  const repoById = new Map()
  for (const repo of Array.isArray(repos) ? repos : []) {
    if (repo?.id) {
      repoById.set(String(repo.id), repo)
    }
  }
  const terminalsList = Array.isArray(terminals) ? terminals : []
  const terminalByHandle = new Map()
  const terminalByLeaf = new Map()
  const terminalByTab = new Map()
  for (const terminal of terminalsList) {
    if (!terminal?.handle) {
      continue
    }
    terminalByHandle.set(terminal.handle, terminal)
    if (terminal.leafId) {
      terminalByLeaf.set(`${terminal.worktreeId}|${terminal.leafId}`, terminal)
    }
    if (terminal.tabId) {
      const key = `${terminal.worktreeId}|${terminal.tabId}`
      if (!terminalByTab.has(key)) {
        terminalByTab.set(key, terminal)
      }
    }
  }
  const snapshotByWorktree = new Map()
  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    if (snapshot?.worktree) {
      snapshotByWorktree.set(snapshot.worktree, snapshot)
    }
  }

  const projects = []
  const usedWorktrees = new Set()
  for (const worktree of Array.isArray(worktrees) ? worktrees : []) {
    if (!worktree?.id || worktree.isArchived === true) {
      continue
    }
    usedWorktrees.add(worktree.id)
    const repo = repoById.get(String(worktree.repoId)) ?? null
    const baseName =
      repoDisplayName(repo) ||
      (worktree.isMainWorktree
        ? cleanText(worktree.displayName) || basename(worktree.path || '') || 'Projeto'
        : basename(worktree.path || '') || cleanText(worktree.displayName) || 'Projeto')
    const worktreeLabel = cleanText(worktree.displayName)
    const name =
      worktree.isMainWorktree || !worktreeLabel || worktreeLabel === baseName
        ? baseName
        : `${baseName} · ${worktreeLabel}`
    const branch = cleanText(worktree.branch).replace(/^refs\/heads\//, '')
    const sessions = []
    const seenHandles = new Set()
    const snapshot = snapshotByWorktree.get(worktree.id)
    const tabs = Array.isArray(snapshot?.tabs) ? snapshot.tabs : []
    for (const tab of tabs) {
      if (tab?.type !== 'terminal') {
        continue
      }
      const agentStatus =
        tab.agentStatus && typeof tab.agentStatus === 'object' ? tab.agentStatus : null
      const handle =
        agentStatus?.terminalHandle ||
        (typeof tab.terminal === 'string' ? tab.terminal : null) ||
        terminalByLeaf.get(`${worktree.id}|${tab.leafId}`)?.handle ||
        terminalByTab.get(`${worktree.id}|${tab.parentTabId}`)?.handle ||
        null
      const terminal =
        (handle ? terminalByHandle.get(handle) : null) ??
        terminalByLeaf.get(`${worktree.id}|${tab.leafId}`) ??
        terminalByTab.get(`${worktree.id}|${tab.parentTabId}`) ??
        null
      const session = buildSession({
        tab,
        terminal,
        worktreeId: worktree.id,
        projectName: name,
        worktreePath: worktree.path ?? '',
        branch
      })
      if (!session || seenHandles.has(session.handle)) {
        continue
      }
      seenHandles.add(session.handle)
      sessions.push(session)
    }
    for (const terminal of terminalsList) {
      if (terminal?.worktreeId !== worktree.id) {
        continue
      }
      if (seenHandles.has(terminal.handle)) {
        continue
      }
      // Closed tabs linger briefly in the host terminal census; only live terminals without a tab snapshot are real sessions.
      if (terminal.connected === false) {
        continue
      }
      const session = buildSession({
        tab: null,
        terminal,
        worktreeId: worktree.id,
        projectName: name,
        worktreePath: worktree.path ?? '',
        branch
      })
      if (!session) {
        continue
      }
      seenHandles.add(session.handle)
      sessions.push(session)
    }
    sessions.sort((a, b) => {
      const aWorking = a.status === 'working' ? 1 : 0
      const bWorking = b.status === 'working' ? 1 : 0
      if (aWorking !== bWorking) {
        return bWorking - aWorking
      }
      return b.updatedAt - a.updatedAt
    })
    const latestSessionAt = sessions.reduce((max, session) => Math.max(max, session.updatedAt), 0)
    projects.push({
      id: worktree.id,
      name,
      path: worktree.path ?? '',
      branch: branch || null,
      color: COLOR_PATTERN.test(String(repo?.badgeColor ?? '')) ? repo.badgeColor : null,
      isMain: worktree.isMainWorktree === true,
      lastActivityAt: Math.max(latestSessionAt, Number(worktree.lastActivityAt) || 0),
      hasSessions: sessions.length > 0,
      sessions
    })
  }
  // Terminals whose worktree was not listed still deserve a home.
  for (const terminal of terminalsList) {
    if (!terminal?.handle || !terminal.worktreeId || usedWorktrees.has(terminal.worktreeId)) {
      continue
    }
    if (terminal.connected === false) {
      continue
    }
    let project = projects.find((entry) => entry.id === terminal.worktreeId)
    if (!project) {
      project = {
        id: terminal.worktreeId,
        name: basename(terminal.worktreePath || '') || 'Projeto',
        path: terminal.worktreePath ?? '',
        branch: cleanText(terminal.branch).replace(/^refs\/heads\//, '') || null,
        color: null,
        isMain: true,
        lastActivityAt: 0,
        hasSessions: true,
        sessions: []
      }
      projects.push(project)
      usedWorktrees.add(terminal.worktreeId)
    }
    const session = buildSession({
      tab: null,
      terminal,
      worktreeId: terminal.worktreeId,
      projectName: project.name,
      worktreePath: terminal.worktreePath ?? '',
      branch: project.branch
    })
    if (session && !project.sessions.some((entry) => entry.handle === session.handle)) {
      project.sessions.push(session)
    }
  }
  for (const project of projects) {
    project.sessions.sort((a, b) => {
      const aWorking = a.status === 'working' ? 1 : 0
      const bWorking = b.status === 'working' ? 1 : 0
      if (aWorking !== bWorking) {
        return bWorking - aWorking
      }
      return b.updatedAt - a.updatedAt
    })
  }
  projects.sort((a, b) => {
    if (a.hasSessions !== b.hasSessions) {
      return a.hasSessions ? -1 : 1
    }
    return b.lastActivityAt - a.lastActivityAt
  })
  const sessionCount = projects.reduce((total, project) => total + project.sessions.length, 0)
  return {
    projects,
    projectCount: projects.length,
    sessionCount
  }
}

export function cleanScreenLines(lines) {
  const out = []
  for (const raw of Array.isArray(lines) ? lines : []) {
    let line = String(raw ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/\t/g, '  ')
      .replace(/\s+$/u, '')
    line = line.replace(/^(\s*)┃\s?/u, '$1  ')
    line = line.replace(/ {4,}/g, '   ')
    out.push(line)
  }
  while (out.length > 0 && !out[0].trim()) {
    out.shift()
  }
  while (out.length > 0 && !out.at(-1).trim()) {
    out.pop()
  }
  const compact = []
  let blankRun = 0
  for (const line of out) {
    if (!line.trim()) {
      blankRun += 1
      if (blankRun <= 2) {
        compact.push('')
      }
    } else {
      blankRun = 0
      compact.push(line)
    }
  }
  return compact
}
