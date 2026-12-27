/* THE ENDPOINTS of `/api/telegram/link/**`; the module registers one route per handler. A person connects their own chat: in an «enter
   as» visit the chat is seen and nothing is changed, a link would connect the visitor's Telegram. The webhook is Telegram's alone. */

import { defineHandler, type EventHandler, readBody } from 'nitro/h3'

import { defineAuthenticatedEventHandler, type ProtectedEvent } from '../../access/server/index.ts'
import { conflictAppError, forbiddenAppError, unauthorizedAppError } from '../../errors/server.ts'
import { OWN_VISIT } from '../../people/visit.ts'
import { quiet, type TelegramDatabase, type TelegramLinkOptions } from './options.ts'
import type { RouteName } from './route-table.ts'
import type { Sender } from './send.ts'
import type { Store } from './store.ts'
import type { TelegramLinkState, TelegramTrial } from './types.ts'
import type { Webhook } from './webhook.ts'

const TRIAL: Record<'sent' | 'blocked' | 'failed', TelegramTrial> = {
  sent: { text: 'Сообщение отправлено: посмотрите в Telegram', isOk: true },
  blocked: { text: 'Бот остановлен: откройте его в Telegram и нажмите «Запустить»', isOk: false },
  failed: { text: 'Не отправилось. Попробуйте ещё раз позже', isOk: false },
}

const signedIn = <Result>(handler: (event: ProtectedEvent) => Promise<Result>) =>
  defineAuthenticatedEventHandler((event) => quiet(() => handler(event)))

/* A write of one's own chat: not the visitor's to make. */
const own = <Result>(handler: (person: string) => Promise<Result>) =>
  signedIn(async (event) => {
    if (typeof event.context.session.impersonatedBy === 'string') throw forbiddenAppError(OWN_VISIT)
    return handler(event.context.user.id)
  })

export function createRoutes<Db extends TelegramDatabase>(
  { bot }: TelegramLinkOptions<Db>,
  { post }: Sender,
  { read, invite, unlink, takeTrial }: Store<Db>,
  { isFromTelegram, handle, answer, reply, words }: Webhook,
): Record<RouteName, EventHandler> {
  /* What a person is offered: without the name there is no link to make, without the token nothing comes. */
  function offered(): { token: string; name: string } | undefined {
    const { token, name } = bot()
    return token && name ? { token, name: name.replace(/^@/u, '') } : undefined
  }

  function required(): { token: string; name: string } {
    const found = offered()
    if (!found) throw conflictAppError('Telegram здесь не настроен')
    return found
  }

  const stateOf = async (person: string): Promise<TelegramLinkState> => ({
    ...(await read(person)),
    bot: offered()?.name,
  })

  return {
    state: signedIn((event) => stateOf(event.context.user.id)),

    invite: own(async (person) => invite(person, required().name)),

    trial: own(async (person) => {
      const { token } = required()
      const chat = await takeTrial(person)
      return TRIAL[await post(token, chat, await words.trial(person))]
    }),

    disconnect: own(async (person) => {
      const chat = await unlink(person)
      /* Not awaited: the chat is disconnected whatever becomes of the goodbye. */
      if (chat !== undefined) void reply(chat, () => words.goodbye([person]))
      return stateOf(person)
    }),

    webhook: defineHandler(async (event) => {
      const { token } = bot()
      if (!token || !isFromTelegram(event.req.headers.get('x-telegram-bot-api-secret-token'), token)) {
        throw unauthorizedAppError()
      }
      /* Whatever Telegram sends is answered 200; only a failure of the database is worth bringing again. */
      const update: unknown = await readBody(event).catch(() => undefined)
      if (!(await handle(update))) await answer(update)
      return { ok: true as const }
    }),
  }
}
