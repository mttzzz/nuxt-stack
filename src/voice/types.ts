/* «ЧТО НОВОГО» AND «СКАЗАТЬ, ЧТО НЕУДОБНО»: what the server, the tab and the command in the pod say to each other. The file goes
   everywhere and imports types alone. */

import type { LivePart } from '../realtime/types.ts'

/** A news entry in the card beside the menu. */
export interface NewsCard {
  /** `2026.12.26-9`: the day and the number within it, the order of the feed. */
  version: string
  /** `YYYY-MM-DD`. */
  date: string
  title: string
  /** One line: `line` of the file, or the first item of its list, without markup. */
  line: string
  /** The page where it works, and the words of the link to it. */
  to?: string
  try?: string
}

export interface NewsEntry extends NewsCard {
  /** The whole text, rendered at build time. */
  html: string
}

/** A file of news as the build put it on the server. */
export interface NewsFile extends NewsEntry {
  /** Names of audiences; empty means everybody. */
  for: string[]
  /** Messages this entry fulfils. */
  answers: number[]
}

export interface NewsPage {
  data: NewsEntry[]
  /** `before` of the next page. */
  next: string | null
  total: number
}

/**
 * `open`: nobody has answered what the person wrote last; `taken`: in work; `answered`; `done`: a news entry says it works.
 * Words of the person after that make it `open` again.
 */
export type VoiceState = 'open' | 'taken' | 'answered' | 'done'

/** What attaches itself to a message, a line per item. The person can take any of them away. */
export interface VoiceAttachment {
  icon?: string
  label: string
  value: string
}

/** What the tab knows about a recording it has made and nobody else can tell cheaply: `webm` of a recorder does not say its length. */
export interface VoiceRecording {
  seconds: number
  /** Loudness along the recording, 0-100, at most `PEAKS_MAX` of them: the wave of the player. */
  peaks: number[]
}

export interface VoiceFile {
  /** `[\w-]+`: it stands in addresses and in a command line. */
  id: string
  name: string
  type: string
  size: number
  /** Only of a voice recording. */
  recording?: VoiceRecording & {
    /** `null` while a machine has not read it yet; `''`: no speech in it. */
    transcript: string | null
    /** The machine could not read it: nothing more to wait for, the author sees no error. */
    isUnreadable?: boolean
  }
  /** An address of the portal: the author and those who answer may open it. */
  url: string
}

export interface VoiceReply {
  id: number
  /** `team` signs with the name of the portal, whoever has written it. */
  from: 'person' | 'team'
  text: string
  files: VoiceFile[]
  /** ISO. */
  at: string
  /** The news entry that fulfilled the message. */
  news?: Pick<NewsCard, 'version' | 'date' | 'title'>
  /** What it answers, chosen by the person: the id of an earlier reply of the same message, `0` for the message itself. */
  quoted?: number
  /** The page the person was on, in the words of the menu, and its address: only when it is not the page of the message. */
  page?: string
  path?: string
  /** The author has not opened it yet. Only on replies of the team. */
  isUnread?: boolean
  /** What the author's tab has sent it under: a copy it still holds has arrived. */
  key?: string
}

export interface VoiceMessage {
  id: number
  text: string
  /** The page the message is about, in the words of the menu. */
  page: string
  state: VoiceState
  /** ISO. */
  at: string
  /** ISO: when the team took it in work last; it stays after that. */
  takenAt?: string
  /** As `VoiceReply.key`. */
  key?: string
  files: VoiceFile[]
  replies: VoiceReply[]
}

/** A message as those who answer see it. */
export interface InboxMessage extends VoiceMessage {
  author: VoicePerson
  /** The address that was on the screen, inside the portal. */
  path: string
  context: VoiceAttachment[]
}

export interface VoicePerson {
  id: string
  /** `null`: the person is no longer in the portal. */
  name: string | null
  email?: string
  /** Beside the name: a company, a salon. */
  note?: string
}

export interface InboxPage {
  data: InboxMessage[]
  /** `before` of the next page. */
  next: number | null
  counts: Record<VoiceState | 'all', number>
}

/** All the menu needs, one small answer: a project puts it into its first read (`seedVoice`), or the menu asks for it after the first screen. */
export interface VoiceSummary {
  /** The newest first: of every page the entries lead to, the newest `CARDS` this person may see, and as many that lead nowhere. The server
   *  does not know the menu; whatever pages it has, the newest `CARDS` of the reachable entries are among these. */
  news: NewsCard[]
  /** How many entries this person may see, by the page they lead to; `null`: nowhere. */
  totals: { to: string | null; count: number }[]
  /** The newest version the person has seen. */
  seen: string | null
  /** Unread replies of the team. */
  unread: number
  /** Messages waiting for an answer; only for those who answer. */
  waiting?: number
  /** Whether files can be attached. */
  hasFiles: boolean
  announcement?: VoiceAnnouncement
  /** The name the team's replies are signed with: `team` of the server. */
  team?: string
  /** The id of the signed-in person: the tab keeps drafts per person. */
  person?: string
  /** The server tells of every change by a live message: a tab whose connection is up does not ask by itself. */
  isTold?: boolean
  /** What the project's own part of the answers is made of: `live` of the server. */
  live?: readonly LivePart[]
  /** An «enter as» visit: the tab says why nothing can be sent and marks nothing. */
  isVisit?: boolean
}

/** An entry shown once in a window. */
export interface VoiceAnnouncement extends NewsEntry {
  id: number
}

/** One launch of an announcement, for those who launch them. */
export interface VoiceLaunch {
  id: number
  version: string
  /** `null`: this build has no file of that version, nobody is shown anything. */
  entry: Pick<NewsCard, 'version' | 'date' | 'title'> | null
  /** ISO. */
  startedAt: string
  expiresAt: string
  /** ISO; `null` while nobody has closed it. */
  endedAt: string | null
  status: 'active' | 'withdrawn' | 'replaced' | 'expired'
  /** How many people have seen it. */
  shown: number
}

export interface SendBody {
  text: string
  page: string
  path: string
  context: VoiceAttachment[]
  files: SentFile[]
}

export interface ReplyBody {
  text: string
  files: SentFile[]
  /** As `VoiceReply.quoted`. */
  quoted?: number
}

/** An uploaded file by its key; with `recording` it is a voice message. Text or at least one file is required. */
export interface SentFile {
  key: string
  recording?: VoiceRecording
}

/** The words by which live messages name what the reads of this part are made of (`meta.live`). No table of a project can be called so. */
export const LIVE = { messages: 'nuxt-stack/voice', seen: 'nuxt-stack/voice-seen' } as const

/* Shared limits: the field in the tab counts by the same numbers the server checks. */
/** At most so many entries stand in the card of the menu. */
export const CARDS = 5

export const TEXT_MAX = 4000
export const FILES_MAX = 30
export const FILE_MAX_MB = 200
/** All the files of one message or reply together. */
export const FILES_MAX_MB = 500
export const RECORDING_MAX_SECONDS = 600
export const PEAKS_MAX = 64
export const CONTEXT_MAX = 12

const VERSION = /^(?<day>\d{4}\.\d{2}\.\d{2})-(?<number>\d+)$/u

/** The order of versions: `2026.12.26-10` is newer than `2026.12.26-9`. */
export function compareVersions(one: string, other: string): number {
  const [a, b] = [VERSION.exec(one)?.groups, VERSION.exec(other)?.groups]
  if (!a || !b) return one < other ? -1 : one > other ? 1 : 0
  return a.day === b.day ? Number(a.number) - Number(b.number) : a.day! < b.day! ? -1 : 1
}
