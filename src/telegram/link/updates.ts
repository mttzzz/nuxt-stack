/* WHAT TELEGRAM SENDS, read down to what the link answers. Only private chats: the messages go to people. */

import { isFields } from '../../errors/fields.ts'

/** Marks the tokens of the package among the payloads of `/start`: a project's webhook has deep links of its own. */
export const TOKEN_PREFIX = 'link_'

export interface Chat {
  chat: string
  username: string | null
  firstName: string | null
}

export type Incoming = Chat & { id: number } & (
    | { what: 'start'; payload: string | undefined }
    /* `kicked`: the person has stopped the bot; `member`: started it again. */
    | { what: 'stop' | 'text' | 'kicked' | 'member' }
  )

const COMMAND = /^\/(?<name>start|stop)(?:@\w+)?(?:\s+(?<payload>\S+))?$/u

const textOf = (value: unknown): string | null =>
  typeof value === 'string' ? value.replaceAll('\u0000', '') || null : null

/** `undefined`: nothing the link could do about it. */
export function readUpdate(update: unknown): Incoming | undefined {
  if (!isFields(update) || !Number.isSafeInteger(update.update_id)) return undefined
  const member = update.my_chat_member
  const source = isFields(member) ? member : update.message
  if (!isFields(source) || !isFields(source.chat)) return undefined
  const { id: chat, type, username, first_name: firstName } = source.chat
  if (type !== 'private' || !Number.isSafeInteger(chat)) return undefined
  const from = {
    id: Number(update.update_id),
    chat: String(chat),
    username: textOf(username),
    firstName: textOf(firstName),
  }

  if (isFields(member)) {
    const status = isFields(member.new_chat_member) ? member.new_chat_member.status : undefined
    return status === 'kicked' || status === 'member' ? { ...from, what: status } : undefined
  }
  if (typeof source.text !== 'string') return undefined
  const { name, payload } = COMMAND.exec(source.text.trim())?.groups ?? {}
  if (name === 'start') return { ...from, what: 'start', payload }
  return { ...from, what: name === 'stop' ? 'stop' : 'text' }
}
