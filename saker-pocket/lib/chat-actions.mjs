import { randomUUID } from 'node:crypto'
import { PocketError } from './pocket-error.mjs'
import { RuntimeUnavailableError } from './runtime-client.mjs'
import {
  answerGroupBytes,
  buildAskAnswerGroups,
  buildCodexAskAnswerGroups,
  formatAskAnswerMessage,
  normalizeSelections,
  PromptInputError
} from './pending-prompt.mjs'
import {
  buildImageAttachmentPayload,
  detectImageFormatFromBase64,
  sanitizeImageFileName
} from './image-attachment.mjs'

const SAFE_CLIENT = { id: 'saker-pocket', type: 'desktop' }
const ESC = '\x1b'
const HANDLE_PATTERN = /^[A-Za-z0-9_-]{1,160}$/
const IMAGE_CHUNK_BASE64_CHARS = 512 * 1024
const MAX_IMAGE_BASE64_CHARS = 24 * 1024 * 1024
const QUESTION_STEP_DELAY_MS = 1000
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/
const DATA_URL_PREFIX_RE = /^data:image\/[a-z0-9.+-]+;base64,/i
// Mirrors Saker's bounded agent TUI input clear: Ctrl+U then Ctrl+K across 15 logical lines.
const CLEAR_AGENT_INPUT = `${'\x15'.repeat(29)}${'\x0b'.repeat(29)}`

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sendRefusedError(send, fallbackMessage) {
  const reason = send?.refusedReason
  const message =
    reason === 'no-agent'
      ? 'O agente não está pronto para receber isso agora.'
      : reason === 'permission'
        ? 'O agente está aguardando uma permissão no PC.'
        : fallbackMessage
  return new PocketError(409, reason === 'no-agent' ? 'no_agent' : 'send_refused', message, {
    refusedReason: reason ?? null
  })
}

export class SakerChatActions {
  constructor(stateService, runtime) {
    this.stateService = stateService
    this.runtime = runtime
    this.answeringHandles = new Set()
    this.pendingAttachments = new Map()
  }

  async requireWritableSession(handle, message) {
    const session = await this.stateService.requireSession(handle)
    if (!session.connected || !session.writable) {
      throw new PocketError(409, 'chat_not_writable', message)
    }
    return session
  }

  wrapError(error, code, prefix, unavailableMessage) {
    if (error instanceof PocketError) {
      return error
    }
    if (error instanceof RuntimeUnavailableError || error?.code === 'runtime_unavailable') {
      return new PocketError(503, 'runtime_unavailable', unavailableMessage)
    }
    const message = error instanceof Error ? error.message : String(error)
    return new PocketError(502, code, `${prefix}: ${message}`)
  }

  async sendText(handle, text) {
    const result = await this.runtime.call('terminal.send', {
      terminal: handle,
      text,
      enter: true,
      interrupt: false,
      agentPrompt: true,
      client: SAFE_CLIENT
    })
    const send = result?.send
    if (!send?.accepted) {
      throw sendRefusedError(send, 'O Saker recusou o envio desta mensagem.')
    }
    return send
  }

  async sendRaw(handle, text) {
    const result = await this.runtime.call('terminal.send', {
      terminal: handle,
      text,
      enter: false,
      interrupt: false,
      client: SAFE_CLIENT
    })
    const send = result?.send
    if (!send?.accepted) {
      throw sendRefusedError(send, 'O Saker recusou a resposta.')
    }
    return send
  }

  async sendMessage(handle, text) {
    if (typeof text !== 'string' || !text.trim()) {
      throw new PocketError(400, 'empty_message', 'Escreva uma mensagem antes de enviar.')
    }
    if (text.length > 32_000) {
      throw new PocketError(
        413,
        'message_too_long',
        'A mensagem é longa demais para este protótipo.'
      )
    }
    await this.requireWritableSession(handle, 'Este chat não aceita mensagens agora.')
    try {
      const send = await this.sendText(handle, text)
      this.pendingAttachments.delete(handle)
      this.stateService.invalidateState()
      return {
        accepted: true,
        bytesWritten: Number(send.bytesWritten) || 0,
        promptStages: Array.isArray(send.prompt?.stages) ? send.prompt.stages : []
      }
    } catch (error) {
      throw this.wrapError(
        error,
        'send_failed',
        'Não consegui enviar a mensagem',
        'A conexão com o Saker caiu antes de confirmar o envio. Confira no chat antes de tentar de novo.'
      )
    }
  }

  async submitPending(handle) {
    await this.requireWritableSession(handle, 'Este chat não aceita envios agora.')
    try {
      const result = await this.runtime.call('terminal.send', {
        terminal: handle,
        enter: true,
        interrupt: false,
        client: SAFE_CLIENT
      })
      const send = result?.send
      if (!send?.accepted) {
        throw sendRefusedError(send, 'O Saker recusou enviar agora.')
      }
      this.pendingAttachments.delete(handle)
      this.stateService.invalidateState()
      return { accepted: true }
    } catch (error) {
      throw this.wrapError(
        error,
        'submit_failed',
        'Não consegui enviar',
        'A conexão com o Saker caiu antes de confirmar o envio. Confira no chat antes de tentar de novo.'
      )
    }
  }

  async interrupt(handle) {
    await this.requireWritableSession(handle, 'Este chat não aceita comandos agora.')
    try {
      const result = await this.runtime.call('terminal.send', {
        terminal: handle,
        text: '',
        enter: false,
        interrupt: true,
        client: SAFE_CLIENT
      })
      const send = result?.send
      if (!send?.accepted) {
        throw new PocketError(409, 'interrupt_refused', 'O Saker recusou interromper este chat.')
      }
      this.stateService.invalidateState()
      return { accepted: true }
    } catch (error) {
      throw this.wrapError(
        error,
        'interrupt_failed',
        'Não consegui interromper',
        'Não consegui falar com o Saker neste PC.'
      )
    }
  }

  async respondToPrompt(handle, payload) {
    const body = payload && typeof payload === 'object' ? payload : {}
    const promptId = typeof body.promptId === 'string' ? body.promptId : ''
    const action = typeof body.action === 'string' ? body.action : ''
    if (!promptId || !['approval', 'answer', 'cancel'].includes(action)) {
      throw new PocketError(
        400,
        'invalid_prompt_request',
        'Resposta de permissão ou pergunta inválida.'
      )
    }
    if (!HANDLE_PATTERN.test(handle)) {
      throw new PocketError(400, 'invalid_handle', 'Identificador de chat inválido.')
    }
    if (this.answeringHandles.has(handle)) {
      throw new PocketError(409, 'prompt_busy', 'Já estou enviando uma resposta para este chat.')
    }
    this.answeringHandles.add(handle)
    let sentAny = false
    try {
      const session = await this.requireWritableSession(
        handle,
        'Este chat não aceita respostas agora.'
      )
      const prompt = session.pendingPrompt
      if (!prompt || prompt.promptId !== promptId) {
        throw new PocketError(
          409,
          'prompt_not_pending',
          'Essa pergunta não está mais aguardando resposta.'
        )
      }
      const entry = this.stateService.getPromptPlan(promptId)
      if (!entry || entry.handle !== handle) {
        throw new PocketError(
          409,
          'prompt_not_pending',
          'Essa pergunta não está mais aguardando resposta.'
        )
      }
      const plan = entry.plan
      if (action === 'cancel') {
        await this.sendRaw(handle, ESC)
        sentAny = true
      } else if (plan.kind === 'approval') {
        if (action !== 'approval') {
          throw new PocketError(
            400,
            'invalid_prompt_action',
            'Use uma das opções para responder esta permissão.'
          )
        }
        const optionId = typeof body.optionId === 'string' ? body.optionId : ''
        const sendValue = plan.sends.get(optionId)
        if (typeof sendValue !== 'string') {
          throw new PocketError(400, 'option_not_offered', 'Essa opção não está disponível.')
        }
        await this.sendRaw(handle, sendValue)
        sentAny = true
      } else if (plan.kind === 'question') {
        if (action !== 'answer') {
          throw new PocketError(
            400,
            'invalid_prompt_action',
            'Escolha uma opção ou escreva uma resposta.'
          )
        }
        let selections
        try {
          selections = normalizeSelections(plan.ask, body.selections)
        } catch (error) {
          if (error instanceof PromptInputError) {
            throw new PocketError(
              error.code === 'answer_too_long' ? 413 : 400,
              error.code,
              error.message
            )
          }
          throw error
        }
        if (plan.mode === 'message') {
          const text = formatAskAnswerMessage(plan.ask, selections)
          if (!text) {
            throw new PocketError(400, 'empty_answer', 'Escolha uma opção ou escreva uma resposta.')
          }
          await this.sendText(handle, text)
          sentAny = true
        } else {
          const groups =
            plan.mode === 'codex-keys'
              ? buildCodexAskAnswerGroups(plan.ask, selections)
              : buildAskAnswerGroups(plan.ask, selections)
          if (groups.length === 0) {
            throw new PocketError(400, 'empty_answer', 'Escolha uma opção ou escreva uma resposta.')
          }
          for (let index = 0; index < groups.length; index += 1) {
            if (index > 0) {
              await delay(QUESTION_STEP_DELAY_MS)
            }
            try {
              await this.sendRaw(handle, answerGroupBytes(groups[index]))
              sentAny = true
            } catch (error) {
              if (sentAny) {
                this.stateService.recordPromptAnswered(handle, promptId)
                throw new PocketError(
                  502,
                  'prompt_answer_uncertain',
                  'A resposta pode ter sido enviada parcialmente. Confira o chat antes de responder de novo.'
                )
              }
              throw error
            }
          }
        }
      } else {
        throw new PocketError(
          409,
          'prompt_not_pending',
          'Essa pergunta não está mais aguardando resposta.'
        )
      }
      this.stateService.recordPromptAnswered(handle, promptId)
      return { accepted: true }
    } catch (error) {
      throw this.wrapError(
        error,
        'prompt_answer_failed',
        'Não consegui responder',
        'A conexão com o Saker caiu antes de confirmar a resposta. Confira o chat antes de tentar de novo.'
      )
    } finally {
      this.answeringHandles.delete(handle)
    }
  }

  async attachImage(handle, payload) {
    const body = payload && typeof payload === 'object' ? payload : {}
    const rawBase64 = typeof body.base64 === 'string' ? body.base64.trim() : ''
    const contentBase64 = rawBase64.replace(DATA_URL_PREFIX_RE, '')
    if (!contentBase64) {
      throw new PocketError(400, 'missing_image', 'Escolha uma imagem para anexar.')
    }
    if (contentBase64.length > MAX_IMAGE_BASE64_CHARS) {
      throw new PocketError(413, 'image_too_large', 'A imagem é grande demais. Tente uma menor.')
    }
    if (contentBase64.length % 4 === 1 || !BASE64_PATTERN.test(contentBase64)) {
      throw new PocketError(400, 'invalid_image', 'O arquivo enviado não é uma imagem válida.')
    }
    const format = detectImageFormatFromBase64(contentBase64)
    if (!format) {
      throw new PocketError(400, 'unsupported_image', 'Use uma imagem JPG, PNG, WebP ou GIF.')
    }
    const fileName = sanitizeImageFileName(body.fileName, format)
    const session = await this.requireWritableSession(handle, 'Este chat não aceita anexos agora.')
    let uploadId = null
    try {
      const start = await this.runtime.call('clipboard.startImageUpload', {
        expectedBase64Length: contentBase64.length,
        connectionId: null,
        fileName
      })
      uploadId = typeof start?.uploadId === 'string' ? start.uploadId : null
      if (!uploadId) {
        throw new Error('O Saker não abriu um upload de imagem.')
      }
      for (let offset = 0; offset < contentBase64.length; offset += IMAGE_CHUNK_BASE64_CHARS) {
        await this.runtime.call('clipboard.appendImageUploadChunk', {
          uploadId,
          offset,
          contentBase64: contentBase64.slice(offset, offset + IMAGE_CHUNK_BASE64_CHARS)
        })
      }
      const savedPath = await this.runtime.call('clipboard.commitImageUpload', { uploadId })
      uploadId = null
      if (typeof savedPath !== 'string' || !savedPath) {
        throw new Error('O Saker não salvou a imagem.')
      }
      const agent = session.agentType || 'terminal'
      const pasteText = buildImageAttachmentPayload(savedPath, agent)
      const result = await this.runtime.call('terminal.send', {
        terminal: handle,
        text: pasteText,
        enter: false,
        interrupt: false,
        client: SAFE_CLIENT
      })
      const send = result?.send
      if (!send?.accepted) {
        throw sendRefusedError(send, 'O Saker recusou anexar a imagem neste chat.')
      }
      const attachmentId = randomUUID()
      const pending = this.pendingAttachments.get(handle) ?? []
      pending.push({ id: attachmentId, path: savedPath })
      this.pendingAttachments.set(handle, pending)
      this.stateService.invalidateState()
      const padding = contentBase64.endsWith('==') ? 2 : contentBase64.endsWith('=') ? 1 : 0
      return {
        accepted: true,
        fileName,
        bytes: Math.max(0, Math.floor((contentBase64.length * 3) / 4) - padding),
        attachmentId
      }
    } catch (error) {
      if (uploadId) {
        try {
          await this.runtime.call('clipboard.abortImageUpload', { uploadId })
        } catch {
          // ignore abort failures
        }
      }
      if (error instanceof PocketError) {
        throw error
      }
      if (error instanceof RuntimeUnavailableError || error?.code === 'runtime_unavailable') {
        throw new PocketError(
          503,
          'runtime_unavailable',
          'A conexão com o Saker caiu antes de anexar a imagem. Confira o chat antes de tentar de novo.'
        )
      }
      const message = error instanceof Error ? error.message : String(error)
      if (/too large/i.test(message)) {
        throw new PocketError(413, 'image_too_large', 'A imagem é grande demais. Tente uma menor.')
      }
      throw new PocketError(502, 'image_failed', `Não consegui anexar a imagem: ${message}`)
    }
  }

  async syncPendingAttachments(handle, attachmentIds) {
    if (!Array.isArray(attachmentIds) || attachmentIds.length > 4) {
      throw new PocketError(400, 'invalid_attachments', 'Lista de imagens inválida.')
    }
    const ids = attachmentIds.map((id) => (typeof id === 'string' ? id.trim() : ''))
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      throw new PocketError(400, 'invalid_attachments', 'Lista de imagens inválida.')
    }
    const session = await this.requireWritableSession(
      handle,
      'Este chat não aceita alterar anexos agora.'
    )
    const pending = this.pendingAttachments.get(handle) ?? []
    const byId = new Map(pending.map((entry) => [entry.id, entry]))
    const remaining = ids.map((id) => {
      const entry = byId.get(id)
      if (!entry) {
        throw new PocketError(
          409,
          'attachment_not_found',
          'Essa imagem não está mais anexada. Recarregue o chat.'
        )
      }
      return entry
    })
    try {
      await this.sendRaw(handle, CLEAR_AGENT_INPUT)
      const repasted = []
      try {
        for (const entry of remaining) {
          const payload = buildImageAttachmentPayload(entry.path, session.agentType || 'terminal')
          await this.sendRaw(handle, payload)
          repasted.push(entry)
        }
      } catch (error) {
        if (repasted.length > 0) {
          this.pendingAttachments.set(handle, repasted)
        } else {
          this.pendingAttachments.delete(handle)
        }
        throw error
      }
      if (repasted.length > 0) {
        this.pendingAttachments.set(handle, repasted)
      } else {
        this.pendingAttachments.delete(handle)
      }
      this.stateService.invalidateState()
      return {
        accepted: true,
        remaining: repasted.map((entry) => entry.id)
      }
    } catch (error) {
      throw this.wrapError(
        error,
        'attachment_remove_failed',
        'Não consegui remover a imagem',
        'A conexão com o Saker caiu antes de remover a imagem. Confira o chat antes de tentar de novo.'
      )
    }
  }
}
