/* WHAT THE SERVER OF `/telegram/link` AND THE TAB AGREE ON. No imports: the file goes everywhere. */

export const TELEGRAM_ROUTE = '/api/telegram/link'

/** The word by which live messages name the row of a person (`meta.live`). No table of a project can be called so. */
export const LIVE = 'nuxt-stack/telegram'

/** Where a person's messages go. */
export interface TelegramState {
  /** `blocked`: the person has stopped the bot. */
  state: 'off' | 'on' | 'blocked'
  /** «@anna_kov», or the first name of a chat without a username. */
  account?: string | undefined
  /** ISO: when a message last reached the chat; absent: none has yet. */
  deliveredAt?: string | undefined
}

/** The answer of the state and of the disconnection. */
export interface TelegramLinkState extends TelegramState {
  /** The bot, without `@`; absent: there is no bot here. */
  bot?: string | undefined
}

/** A link that connects once. */
export interface TelegramInvite {
  url: string
  /** ISO. */
  expiresAt: string
}

/** What became of a trial message, in words for the person; `isOk: false` is a warning. */
export interface TelegramTrial {
  text: string
  isOk: boolean
}
