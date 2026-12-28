/* THE ROW OF THE PROFILE that connects a person's Telegram: what `/telegram/link` knows, as `/profile` draws it. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, type ComputedRef } from 'vue'

import type { ProfileIcon, TelegramRow } from '../profile/types.ts'
import { dayOf, pillWords, timeWords } from '../voice/dates.ts'
import {
  TELEGRAM_ROUTE,
  type TelegramInvite,
  type TelegramLinkState,
  type TelegramState,
  type TelegramTrial,
} from './link/types.ts'

export type { TelegramLinkState, TelegramState } from './link/types.ts'

/** The state in the cache: a live signal of the project invalidates it. */
export const telegramLinkKey = ['nuxt-stack', 'telegram'] as const

/* Nuxt puts its `$fetch` into `globalThis`; the package has neither its auto-import nor its type. */
type Fetch = <T>(url: string, options?: { method?: 'POST' | 'DELETE'; signal?: AbortSignal }) => Promise<T>
const request: Fetch = (url, options) => (Reflect.get(globalThis, '$fetch') as Fetch)(url, options)

/** «Последнее сообщение дошло вчера в 18:40», in the person's zone. */
export function lastWords({ state, deliveredAt }: TelegramState, now = new Date()): string | undefined {
  if (state === 'off') return undefined
  if (!deliveredAt) return 'Ещё ни одно сообщение не дошло'
  return `Последнее сообщение дошло ${pillWords(dayOf(deliveredAt), now).toLowerCase()} в ${timeWords(deliveredAt)}`
}

export interface TelegramRowOptions {
  id?: string
  label?: string
  hint?: string | undefined
  icon?: ProfileIcon | undefined
  quick?: boolean | undefined
  /** What the question of «Отключить» explains: «Сообщения будут приходить на почту». */
  without?: string | undefined
}

const invite = () => request<TelegramInvite>(`${TELEGRAM_ROUTE}/invite`, { method: 'POST' })

/** The read behind the row, for `useAnswered` of `/query`: the row alone does not tell «not read yet» from «no bot here». */
export const useTelegramRead = () =>
  useQuery({
    queryKey: telegramLinkKey,
    queryFn: ({ signal }) => request<TelegramLinkState>(TELEGRAM_ROUTE, { signal }),
    /* A row that did not come is no reason for the strip over the page. */
    meta: { ownFailure: true, live: 'only the person changes it, in this very row' },
  })

/** The row for a section of the profile; `undefined` while it is read and where there is no bot. */
export function useTelegramRow(options: TelegramRowOptions = {}): ComputedRef<TelegramRow | undefined> {
  const client = useQueryClient()
  const { data } = useTelegramRead()
  const refresh = () => client.refetchQueries({ queryKey: telegramLinkKey })
  const check = async (): Promise<TelegramTrial> => {
    const answer = await request<TelegramTrial>(`${TELEGRAM_ROUTE}/trial`, { method: 'POST' })
    /* The message has arrived, or the bot is found stopped: the row says either. */
    await refresh()
    return answer
  }
  const disconnect = async (): Promise<void> => {
    const left = await request<TelegramLinkState>(TELEGRAM_ROUTE, { method: 'DELETE' })
    client.setQueryData<TelegramLinkState>(telegramLinkKey, left)
  }

  return computed(() => {
    const found = data.value
    if (!found?.bot) return undefined
    const { id = 'telegram', label = 'Telegram', ...rest } = options
    return {
      ...rest,
      id,
      label,
      kind: 'telegram',
      state: found.state,
      account: found.account,
      last: lastWords(found),
      bot: found.bot,
      invite,
      refresh,
      check,
      disconnect,
    }
  })
}
