/* A PERSON CONNECTS THEIR OWN TELEGRAM, the server: `server/telegram.ts` of a project gives what only it knows, the module registers the
   routes (`./setup.ts`). Loads in `bun test`, and touches the database only when asked: a build and a start need none. */

import type { EventHandler } from 'nitro/h3'

import type { LivePart } from '../../realtime/part.ts'
import { tables } from './live.ts'
import type { TelegramDatabase, TelegramLinkOptions } from './options.ts'
import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { createSender, type Sender } from './send.ts'
import { createStore, type Store } from './store.ts'
import { createWebhook, type Webhook } from './webhook.ts'

export { escapeHtml } from '../html.ts'
export type { TelegramBot, TelegramDatabase, TelegramLinkOptions, TransactionOf } from './options.ts'
export type { TelegramOutcome } from './send.ts'
export type { TelegramState } from './types.ts'
export { webhookSecret } from './webhook.ts'
export type { TelegramWords } from './words.ts'

export interface TelegramLink<Db extends TelegramDatabase = TelegramDatabase>
  extends
    Pick<Store<Db>, 'read' | 'link' | 'unlink' | 'move' | 'forget'>,
    Pick<Sender, 'send' | 'note'>,
    Pick<Webhook, 'handle' | 'register'> {
  /** The module's: a ready pod of a rollout notes that it serves, and tells Telegram where the updates go (`register`). */
  served: Store<Db>['served']
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
  /** The module's: what `stack.realtime` tells the tabs of. */
  live: LivePart
}

/**
 * `server/telegram.ts`:
 *
 *     export default defineTelegramLink({
 *       db,
 *       bot: () => ({ token: config.telegramToken, name: 'my_portal_bot', site: 'https://example.com' }),
 *     })
 */
export function defineTelegramLink<Db extends TelegramDatabase>(given: TelegramLinkOptions<Db>): TelegramLink<Db> {
  let isTold = false
  const options: TelegramLinkOptions<Db> = {
    ...given,
    /* Told twice, a tab would read twice. */
    changed: (person) => (isTold ? undefined : given.changed?.(person)),
  }
  const sender = createSender(options)
  const store = createStore(options, sender)
  const webhook = createWebhook(options, sender, store)
  const { read, link, unlink, move, forget, served } = store
  const { handle, register } = webhook
  return {
    send: sender.send,
    note: sender.note,
    read,
    link,
    unlink,
    move,
    forget,
    handle,
    register,
    served,
    routes: createRoutes(options, sender, store, webhook),
    live: {
      tables,
      db: given.db,
      taken: () => {
        isTold = true
      },
    },
  }
}
