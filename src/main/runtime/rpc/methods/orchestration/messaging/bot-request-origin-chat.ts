// An implicit follow-up to the bot whose request the sending turn is working on goes back to the chat
// that sent that request, not to the bot's Home Chat.
import {
  isOrcaSessionId,
  parseOrcaSessionAddress,
  type OrcaSessionId
} from '../../../../../../shared/agent-session/identity/orca-session-address'
import { quotePosixDoubleQuotedUnlessPlain } from '../../../../../../shared/shell/launch/shell-argument-quoting'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { canonicalOrcaSessionId } from '../../../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { botChatMailReach } from '../../bots-chats'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { ActingSender, ReceivingBot } from './bot-recipient'
import { sessionAddress } from './bot-request-conversation'
import { botRequestRecord } from './bot-request-record'

/** Mail to the bot that sent a request the sending turn is working on goes to that request's open chat;
 *  mail that names its own destination or continues no such request is left as it is. Several such
 *  chats are refused: Orca cannot tell which one the follow-up is for. */
export async function routedToRequestOrigin<T extends ReceivingBot>(
  runtime: OrcaRuntimeService,
  acting: ActingSender,
  receiving: T,
  mail: Parameters<typeof requestOriginChat>[3] & { to: string }
): Promise<{ to: string; receiving: T | ReceivingBot }> {
  const origin = await requestOriginChat(runtime, acting, receiving, mail)
  return origin
    ? { to: sessionAddress(origin), receiving: { ...receiving, via: 'address', chat: origin } }
    : { to: mail.to, receiving }
}

async function requestOriginChat(
  runtime: OrcaRuntimeService,
  acting: ActingSender,
  receiving: ReceivingBot,
  mail: { params: { item?: string; type?: string }; pairedSender?: unknown; pairedDevice?: boolean }
): Promise<OrcaSessionId | null> {
  if (
    receiving.via !== 'alias' ||
    receiving.newChat ||
    mail.params.item !== undefined ||
    mail.params.type === 'status' ||
    mail.pairedSender ||
    mail.pairedDevice ||
    acting.worker ||
    !acting.bot ||
    acting.bot.id === receiving.bot.id ||
    !acting.sessionId ||
    isBotGroupMemberSession(acting.sessionId)
  ) {
    return null
  }
  const db = runtime.getOrchestrationDb()
  const origins = new Set<OrcaSessionId>()
  for (const requestId of acting.turn.requestIds) {
    const record = botRequestRecord(db, requestId)
    if (!record || record.purpose === 'status' || record.fromBotId !== receiving.bot.id) {
      continue
    }
    const sent = parseOrcaSessionAddress(db.getMessageById(requestId)?.from_handle)
    if (!sent || !isOrcaSessionId(sent)) {
      continue
    }
    const reach = await botChatMailReach(runtime, receiving.bot, canonicalOrcaSessionId(sent))
    if (reach.kind === 'reachable' && isOrcaSessionId(reach.sessionId)) {
      origins.add(reach.sessionId)
    }
  }
  if (origins.size > 1) {
    throw new OrchestrationError(
      'invalid_argument',
      `You are working on requests from more than one of ${receiving.bot.name}'s chats, so pick the one this is for with --chat <id>. \`orca bot chats --bot ${quotePosixDoubleQuotedUnlessPlain(receiving.bot.name)}\` lists them. Nothing was sent.`
    )
  }
  return origins.values().next().value ?? null
}
