/* ONE PROFILE FOR EVERY PORTAL. A portal describes in data what it knows of a person and what can be changed; the package draws it. A new
   setting is one more row, a new subject one more section: no page is laid out again. What is not described is absent, never greyed out. */

import type { Component } from 'vue'

/** An icon of the project (`i-lucide-…`) or a component. */
export type ProfileIcon = string | Component

/* A write returns a promise. While it runs its control waits; a failure is said in words beside it and what was typed stays; success
   needs no message, the value itself is lit. The portal refreshes its data inside the call, so that the new value is there when it ends. */
type Write<Args extends unknown[] = []> = (...args: Args) => Promise<unknown>

interface RowBase {
  /** Unique in the whole profile: it stands in the address, `?section=notify&row=telegram`. */
  id: string
  label: string
  /** One line of explanation. */
  hint?: string | undefined
  icon?: ProfileIcon | undefined
  /** Stands on the tile itself: the one or two things people really press. */
  quick?: boolean | undefined
}

/** Words or a number. Without `save` and `confirm` it is read only. */
export interface TextRow extends RowBase {
  kind: 'text'
  value: string
  /** In place of an empty value: «Не указан». */
  empty?: string | undefined
  /** Why the person cannot change it and who can: «Её меняет администратор». */
  locked?: string | undefined
  /** It has to be filled, and why: «Без телефона нельзя подать заявку». The empty one asks for attention. */
  needed?: string | undefined
  /** «Скопировать» beside it. */
  copy?: boolean | undefined
  type?: 'text' | 'tel' | 'multiline' | undefined
  max?: number | undefined
  /** An empty value can be saved; otherwise the button waits for words. */
  clearable?: boolean | undefined
  save?: Write<[value: string]> | undefined
  /** Instead of `save`, for the address one signs in with: a code goes to the new one, and only the code changes it. */
  confirm?: { send: Write<[value: string]>; check: Write<[value: string, code: string]> } | undefined
}

export interface SwitchRow extends RowBase {
  kind: 'switch'
  on: boolean
  /** Why it cannot be switched: «Приходят всегда». */
  locked?: string | undefined
  save?: Write<[on: boolean]> | undefined
}

export interface ChoiceRow extends RowBase {
  kind: 'choice'
  value: string
  options: readonly { value: string; label: string; hint?: string | undefined }[]
  locked?: string | undefined
  save?: Write<[value: string]> | undefined
}

/** Leads to a page of the portal. */
export interface LinkRow extends RowBase {
  kind: 'link'
  to: string
  value?: string | undefined
  /** News behind the link: a number on it. */
  count?: number | undefined
}

/** One button: «Подключить этот браузер». */
export interface ActionRow extends RowBase {
  kind: 'action'
  button: string
  value?: string | undefined
  /** Asked first when the press cannot be taken back. */
  question?: ProfileQuestion | undefined
  run: Write
}

export interface ProfileQuestion {
  title: string
  text?: string | undefined
  /** The word on the button that does it: «Отключить». */
  yes: string
}

export interface ListItem {
  id: string
  label: string
  detail?: string | undefined
  icon?: ProfileIcon | undefined
  /** «это устройство», «в сети». */
  badge?: string | undefined
  /** The one the person is at now: it stands first and cannot be ended here. */
  isThis?: boolean | undefined
  /** Without it the item has no button. */
  end?: Write | undefined
}

/** Things with a button each: devices, connected programs, browsers. */
export interface ListRow extends RowBase {
  kind: 'list'
  items: readonly ListItem[]
  /** «устройство», «устройства», «устройств». */
  nouns: readonly [string, string, string]
  /** The word on the button of an item: «Выйти». */
  end?: string | undefined
  /** Asked before an item is ended. */
  question?: ((item: ListItem) => ProfileQuestion) | undefined
  /** «Выйти на других устройствах»: shown when there are others. */
  others?: { label: string; question?: ProfileQuestion | undefined; end: Write } | undefined
  /** How to add one: a page of the portal, or a window of its own. */
  add?: { label: string; to?: string | undefined; run?: (() => unknown) | undefined } | undefined
  empty?: string | undefined
}

/** The connection of a messenger: a window with a code for the camera on a computer, a button on a phone. */
export interface TelegramRow extends RowBase {
  kind: 'telegram'
  /** `blocked`: the person has stopped the bot. */
  state: 'off' | 'on' | 'blocked'
  /** «@anna_kov». */
  account?: string | undefined
  /** «Последнее сообщение дошло вчера в 18:40». */
  last?: string | undefined
  /** The bot, without `@`: «Открыть Telegram» of a stopped one leads there. */
  bot: string
  /** A link that connects once. */
  invite: () => Promise<{ url: string; /** ISO. */ expiresAt: string }>
  /** Reads the state again: called every few seconds while the window waits for «Старт», and when the tab is back. */
  refresh: Write
  /** Sends a trial message and says what became of it; `isOk: false` is drawn as a warning. */
  check?: (() => Promise<{ text: string; isOk: boolean }>) | undefined
  disconnect?: Write | undefined
  /** What the question of «Отключить» explains: «Сообщения будут приходить на почту». */
  without?: string | undefined
}

export interface PasswordRow extends RowBase {
  kind: 'password'
  /** «Изменён 3 месяца назад», «Один на новый и старый сайт». */
  value?: string | undefined
  /** The shortest one the portal takes. */
  min?: number | undefined
  save: Write<[present: string, next: string]>
  /** «Забыли? Пришлём ссылку». May answer the words to say then: where the link went and how long it lives. */
  forgot?: Write | undefined
}

/** What the portal has remembered: chips, each with a cross. An empty row is absent. */
export interface ChipsRow extends RowBase {
  kind: 'chips'
  items: readonly { id: string; label: string; remove?: Write | undefined }[]
  /** «Вернуть как было». */
  reset?: { label: string; question?: ProfileQuestion | undefined; run: Write } | undefined
}

/** A block of the portal: the slot `#row-<id>`, `{ isTile }` tells whether it stands on the tile or in the opened section. */
export interface OwnRow extends RowBase {
  kind: 'own'
  /** The block is worth showing on the tile: a card as others see it. */
  isPicture?: boolean | undefined
}

export type ProfileRow =
  | TextRow
  | SwitchRow
  | ChoiceRow
  | LinkRow
  | ActionRow
  | ListRow
  | TelegramRow
  | PasswordRow
  | ChipsRow
  | OwnRow

/** What the subject says at a glance, when the portal knows it better than its rows do. */
export interface ProfileSummary {
  /** «37,42», «Активна», «2 записи». */
  value: string
  /** «BYN». */
  unit?: string | undefined
  /** «Хватит примерно на 12 дней». */
  caption?: string | undefined
  /** A share of something, 0-1: days of the subscription left. */
  progress?: { part: number; label: string } | undefined
  /** The last days, the oldest first: a small chart without axes. `label` says what it counts: «Последние 14 дней». */
  bars?: { values: readonly number[]; label: string } | undefined
  /** Words worth two or three lines: the memory of the assistant, a text about oneself. Line breaks are kept. */
  quote?: string | undefined
}

export interface ProfileSection {
  /** Stands in the address: `?section=notify`. */
  id: string
  title: string
  icon: ProfileIcon
  /** One line under the title of the opened section. */
  hint?: string | undefined
  /** What people come to this page for, one on a board: it stands first and large, above what asks for attention. */
  isMain?: boolean | undefined
  /** It belongs to the chosen account (a company), not to the person: the switch of accounts stands on it. */
  ofAccount?: boolean | undefined
  summary?: ProfileSummary | undefined
  rows: readonly ProfileRow[]
  /** Its data are on their way: the tile keeps its place. */
  isLoading?: boolean | undefined
  /** Its data did not come: said in words, with «Повторить». */
  failure?: { text: string; retry: () => unknown } | undefined
  /** Called when the section opens: what is dear is asked for only then. */
  onOpen?: (() => unknown) | undefined
}

export type ProfileFact = TextRow | ChoiceRow | LinkRow

export interface ProfilePerson {
  /** As people read it. Empty: the heading invites to add one, or, without `naming`, `email` stands in its place. */
  name: string
  email?: string | undefined
  /** The address of the picture, as in `<PersonAvatar>`. */
  image?: string | null | undefined
  /** The person changes the picture here (`/avatars` is on). */
  hasPhotoEdit?: boolean | undefined
  onPhoto?: ((image: string | null) => unknown) | undefined
  /** Who they are here, by the portal's words: a role, a company, a place. */
  words?: readonly string[] | undefined
  /** What the name is made of, changed in the heading itself: one field or two. */
  naming?:
    | {
        fields: readonly { id: string; label: string; value: string; max?: number | undefined }[]
        hint?: string | undefined
        save: Write<[values: Readonly<Record<string, string>>]>
      }
    | undefined
  /** Why the name cannot be changed: «Имя берём из 1С». */
  nameLocked?: string | undefined
  /** What stands under the name, each changed where it stands: the address, the phone, the place of work. */
  facts?: readonly ProfileFact[] | undefined
}

export interface ProfileAccount {
  id: string
  label: string
  /** «37,42 BYN · до 19 января». */
  hint?: string | undefined
}

/** What the tile of the chat is called, where «поддержка» is somebody else: «Чат с разработчиками», «Написать разработчикам». */
export interface ProfileChatWords {
  title: string
  write: string
}
