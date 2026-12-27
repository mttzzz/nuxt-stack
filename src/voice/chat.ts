/* THE CHAT of «Сказать, что неудобно», as rules without Vue: the person's topics as one feed, the ticks, what a quote shows and where the
   words go. The server keeps a message as a topic with its replies; the person sees one conversation and no topics. */

import { dayOf } from './dates.ts'
import type { Outgoing } from './draft.ts'
import type { VoiceFile, VoiceMessage, VoiceReply } from './types.ts'

export type Side = 'person' | 'team'

/** What a quote shows of the bubble it quotes. */
export interface Quote {
  topic: number
  /** As `VoiceReply.quoted`: `0` the message itself, else the id of the reply. */
  quoted: number
  side: Side
  words: string
  /** The bubble to scroll to. */
  key: string
}

/** A message or a reply as it stands in the feed, or one still on its way. */
export interface Bubble {
  key: string
  side: Side
  /** ISO. */
  at: string
  topic: number | undefined
  /** `0` the message itself, else the id of the reply; `undefined` while it is on its way. */
  own: number | undefined
  text: string
  files: readonly VoiceFile[]
  news: VoiceReply['news']
  isUnread: boolean
  /** The team has seen it: two ticks. */
  isSeen: boolean
  quote: Quote | undefined
  outgoing: Outgoing | undefined
  /** The first and the last of consecutive bubbles of one side. */
  isFirst: boolean
  isLast: boolean
}

export type Row =
  | { kind: 'day'; key: string; day: string }
  | { kind: 'taken'; key: string }
  | { kind: 'unread'; key: string }
  | ({ kind: 'bubble' } & Bubble)

/** The words a quote and an announcement of a new reply show for a bubble. */
export function quoteWords({ text, files, news }: Pick<Bubble, 'text' | 'files' | 'news'>): string {
  if (text) return text
  if (news) return `Готово: ${news.title}`
  const [file] = files
  if (file === undefined) return ''
  if (file.recording) return 'Голосовое сообщение'
  return file.type.startsWith('image/') ? 'Фото' : file.name
}

/* A bubble with what it quotes of its own message, when the person chose that. */
type Said = Bubble & { quoted?: number | undefined }

const bubble = (own: Pick<Said, 'key' | 'side' | 'at' | 'topic' | 'own' | 'text' | 'files'> & Partial<Said>): Said => ({
  news: undefined,
  isUnread: false,
  isSeen: false,
  quote: undefined,
  outgoing: undefined,
  isFirst: true,
  isLast: true,
  ...own,
})

/* The team has seen a word of the person once it took the message in work or has answered after it. */
function isSeen({ takenAt, replies }: VoiceMessage, at: string): boolean {
  return (takenAt !== undefined && at <= takenAt) || replies.some((reply) => reply.from === 'team' && reply.at >= at)
}

function sentBubbles(messages: readonly VoiceMessage[]): Said[] {
  const all = messages.flatMap((message) => [
    bubble({
      key: `m${message.id}`,
      side: 'person',
      at: message.at,
      topic: message.id,
      own: 0,
      text: message.text,
      files: message.files,
      isSeen: isSeen(message, message.at),
    }),
    ...message.replies.map((reply) =>
      bubble({
        key: `r${reply.id}`,
        side: reply.from,
        at: reply.at,
        topic: message.id,
        own: reply.id,
        text: reply.text,
        files: reply.files,
        news: reply.news,
        quoted: reply.quoted,
        isUnread: reply.isUnread === true,
        isSeen: reply.from === 'person' && isSeen(message, reply.at),
      }),
    ),
  ])
  return all.toSorted((one, other) =>
    one.at === other.at ? one.topic! - other.topic! || one.own! - other.own! : one.at < other.at ? -1 : 1,
  )
}

/* What is on its way stands where it was sent: before what the server has written since, after what went before it. */
function withOutgoing(sent: Said[], outgoing: readonly Outgoing[]): Said[] {
  const all = [...sent]
  let from = 0
  for (const item of outgoing) {
    const { after, to } = item
    const newer = all.findIndex(
      (one, at) =>
        at >= from &&
        after !== undefined &&
        one.outgoing === undefined &&
        (one.own === 0 ? one.topic! > after.message : one.own! > after.reply),
    )
    const at = newer < 0 ? all.length : newer
    const where = typeof to === 'object' ? to : undefined
    all.splice(
      at,
      0,
      bubble({
        key: `o${item.id}`,
        side: 'person',
        at: item.at,
        /* One that follows the one before it will most likely be there too. */
        topic: where?.topic ?? (to === 'follow' ? all[at - 1]?.topic : undefined),
        own: undefined,
        text: item.text,
        files: [],
        quoted: where?.quoted,
        outgoing: item,
      }),
    )
    from = at + 1
  }
  return all
}

/* The quote the person chose; and one of the other side's last words when the bubble above is of another message, so that no answer hangs
   under a foreign question. */
function quoteAll(all: Said[]): void {
  const byOwn = new Map<string, Said>()
  const newest = new Map<string, Said>()
  let previous: Said | undefined
  for (const one of all) {
    const { topic, side, own, quoted } = one
    let source: Said | undefined
    if (quoted !== undefined) source = byOwn.get(`${topic}:${quoted}`)
    else if (previous && topic !== undefined && previous.topic !== topic) {
      source = newest.get(`${topic}:${side === 'team' ? 'person' : 'team'}`)
    }
    if (source) {
      one.quote = {
        topic: source.topic!,
        quoted: source.own!,
        side: source.side,
        words: quoteWords(source),
        key: source.key,
      }
    }
    if (topic !== undefined && own !== undefined) {
      byOwn.set(`${topic}:${own}`, one)
      newest.set(`${topic}:${side}`, one)
    }
    previous = one
  }
}

/** The feed: old above, new below, with the days, «Взяли в работу» and «Новые сообщения» before the bubble `unreadFrom`. */
export function feedRows(
  messages: readonly VoiceMessage[],
  outgoing: readonly Outgoing[],
  unreadFrom: string | undefined,
): Row[] {
  /* One whose answer is late or lost may stand in the list already. */
  const written = new Set(messages.flatMap(({ key, replies }) => [key, ...replies.map((reply) => reply.key)]))
  const all = withOutgoing(
    sentBubbles(messages),
    outgoing.filter(({ key }) => !written.has(key)),
  )
  quoteAll(all)
  const taken = messages.flatMap(({ takenAt }) => (takenAt === undefined ? [] : [takenAt])).toSorted()
  const rows: Row[] = []
  let day = ''
  let takenShown = 0
  const enter = (at: string): void => {
    const own = dayOf(at)
    if (own === day) return
    day = own
    rows.push({ kind: 'day', key: `day-${own}`, day: own })
  }
  /* Takings with nothing between them are one line. */
  /* `~` is after every ISO moment. */
  const sayTaken = (until = '~'): void => {
    while (takenShown < taken.length && taken[takenShown]! <= until) {
      const at = taken[takenShown]!
      takenShown += 1
      if (rows.at(-1)?.kind === 'taken') continue
      enter(at)
      rows.push({ kind: 'taken', key: `taken-${at}` })
    }
  }
  for (const { quoted: _, ...one } of all) {
    sayTaken(one.at)
    enter(one.at)
    if (one.key === unreadFrom) rows.push({ kind: 'unread', key: 'unread' })
    rows.push({ kind: 'bubble', ...one })
  }
  sayTaken()
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'bubble') continue
    const [above, below] = [rows[index - 1], rows[index + 1]]
    row.isFirst = above?.kind !== 'bubble' || above.side !== row.side
    row.isLast = below?.kind !== 'bubble' || below.side !== row.side
  }
  return rows
}

/** The key of the first reply of the team the author has not opened; `seen` are those read since the list was. */
export function firstUnread(messages: readonly VoiceMessage[], seen: ReadonlySet<number>): string | undefined {
  const unread = messages
    .flatMap(({ replies }) => replies)
    .filter((reply) => reply.isUnread === true && !seen.has(reply.id))
    .toSorted((one, other) => (one.at === other.at ? one.id - other.id : one.at < other.at ? -1 : 1))
  return unread[0] && `r${unread[0].id}`
}

export interface LastSaid {
  topic: number
  at: string
  /** Where the person was when they wrote in it last. */
  page: string
  /** The words are the team's, and not the news of a fulfilled wish: they may be waiting for an answer. */
  isAsked: boolean
}

/** The newest word of either side. */
export function lastSaid(messages: readonly VoiceMessage[]): LastSaid | undefined {
  let last: LastSaid | undefined
  for (const { id, page, at, replies } of messages) {
    const said: LastSaid = { topic: id, at, page, isAsked: false }
    for (const reply of replies) {
      if (reply.from === 'person') said.page = reply.page ?? page
      if (reply.at < said.at) continue
      said.at = reply.at
      said.isAsked = reply.from === 'team' && reply.news === undefined
    }
    if (!last || said.at > last.at) last = said
  }
  return last
}

/** A message with its topic, or a new one. */
export type Destination = { topic: number; quoted?: number } | 'new'

const HOUR_MS = 3_600_000
/* A conversation about the page on the screen goes on for this long, and so long a word of the team waits for an answer. */
const RECENT_MS = 3 * 24 * HOUR_MS

/**
 * Where the words go: a quote, to its message; a letter that opened the panel, to the message it is about; while others are still going,
 * after the one before (`follow`); a fresh conversation, a recent one about this page and a recent word of the team go on; anything else
 * starts a new message.
 */
export function destinationOf({
  quote,
  letter,
  isSending,
  last,
  page,
  now,
}: {
  quote: { topic: number; quoted: number } | undefined
  /** The message a letter or a notice has led to, while nothing is sent yet. */
  letter: number | undefined
  isSending: boolean
  last: LastSaid | undefined
  /** The page on the screen, in the words of the menu. */
  page: string | undefined
  now: number
}): Destination | 'follow' {
  if (quote) return { topic: quote.topic, quoted: quote.quoted }
  if (letter !== undefined) return { topic: letter }
  if (isSending) return 'follow'
  if (last) {
    const age = now - Date.parse(last.at)
    if (age < HOUR_MS || (age < RECENT_MS && (last.isAsked || last.page === page))) return { topic: last.topic }
  }
  return 'new'
}

/** The letter in the round of the team: of the portal's name in «…», else of the word after «Команда». */
export function faceOf(team: string): string {
  const named = /«\s*(?<letter>[\p{L}\p{N}])/u.exec(team) ?? /^команда\s+(?<letter>[\p{L}\p{N}])/iu.exec(team)
  return (named?.groups!.letter ?? Array.from(team)[0] ?? '').toLocaleUpperCase('ru')
}
