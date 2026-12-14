import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { botChat, receiveBotHomeMail } from '../federation/sending-bot-turn.test-fixture'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import {
  DOCS_CHAT,
  DOCS_THREAD,
  journals,
  message,
  RANGER_CHAT,
  RANGER_THREAD,
  setupBotMail
} from './bot-recipient.test-fixture'
import { sessionAddress } from './bot-request-conversation'

vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)

const harness = createOrchestrationRpcHarness()
let mail: ReturnType<typeof setupBotMail>

beforeEach(() => {
  mail = setupBotMail(harness)
  receiveBotHomeMail(mail.runtime, botChat('Docs', DOCS_CHAT), {
    others: [DOCS_THREAD, RANGER_THREAD, RANGER_CHAT].map((id) => botChat('Chat', id).record)
  })
  vi.mocked(mail.runtime.bots.list).mockReturnValue(mail.bots)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  harness.cleanup()
})

/** Ranger's `asker` chat asks Docs; the request is the one Docs' Home turn is working on. */
async function docsTakesQuestionFrom(...askers: string[]) {
  const messages: { messageId: string; runId: null; from: string }[] = []
  for (const asker of askers) {
    const sent = await mail.sent(asker, { to: 'bot:Docs', type: 'question', body: 'Review?' })
    messages.push({ messageId: sent.message.id, runId: null, from: sessionAddress(asker) })
  }
  journals[DOCS_CHAT] = [
    message('take', {
      from: {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: sessionAddress(DOCS_CHAT),
          dispatchId: null,
          messages
        }
      }
    })
  ]
}

it('sends a follow-up without --chat to the chat the request came from', async () => {
  await docsTakesQuestionFrom(RANGER_THREAD)

  const sent = await mail.sent(DOCS_CHAT, { to: 'bot:Ranger', type: 'question', body: 'Which?' })

  expect(mail.db.getMessageById(sent.message.id)?.to_handle).toBe(sessionAddress(RANGER_THREAD))
})

it('keeps an explicit --chat and mail that continues no request', async () => {
  await docsTakesQuestionFrom(RANGER_THREAD)

  const named = await mail.sent(DOCS_CHAT, {
    to: 'bot:Ranger',
    chat: RANGER_CHAT,
    type: 'question',
    body: 'Which?'
  })
  expect(mail.db.getMessageById(named.message.id)?.to_handle).toBe(sessionAddress(RANGER_CHAT))

  const unrelated = await mail.sent(DOCS_THREAD, {
    to: 'bot:Ranger',
    type: 'question',
    body: 'Which?'
  })
  expect(mail.db.getMessageById(unrelated.message.id)?.to_handle).not.toBe(
    sessionAddress(RANGER_THREAD)
  )
})

it('asks for --chat when the turn works on requests from two chats', async () => {
  await docsTakesQuestionFrom(RANGER_THREAD, RANGER_CHAT)

  await expect(
    mail.sent(DOCS_CHAT, { to: 'bot:Ranger', type: 'question', body: 'Which?' })
  ).rejects.toThrow(/with --chat/)
})
