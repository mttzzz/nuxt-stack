/* WHAT A PERSON HAS WRITTEN, ATTACHED AND SAID, AND WHAT IS ON ITS WAY. It outlives the panel and the menu that drew it: the words of the
   field and of what did not go survive closing and a reload, files and recordings closing; what is sent goes one after another while the
   panel is shut. While anything would be lost, leaving the page asks first. */

import type { QueryClient } from '@tanstack/vue-query'
import { effectScope, markRaw, reactive, shallowReactive, watch } from 'vue'

import { isFields } from '../errors/fields.ts'
import { isOutcome, newKey } from '../operations/client.ts'
import { KEY_HEADER } from '../operations/headers.ts'
import { readAfterWrite } from '../query/index.ts'
import { uploadFiles } from '../uploads/client.ts'
import type { UploadTicket } from '../uploads/rules.ts'
import { holds } from '../version/state.ts'
import { fileCount, MB } from './amounts.ts'
import type { Destination, Quote } from './chat.ts'
import { request, voiceKeys } from './client.ts'
import { recording } from './recording-state.ts'
import { release } from './thumbs.ts'
import {
  FILE_MAX_MB,
  FILES_MAX,
  FILES_MAX_MB,
  type SendBody,
  type SentFile,
  type VoiceMessage,
  type VoiceRecording,
  type VoiceSummary,
} from './types.ts'

/** A file of the field or of a message on its way; with `recording`, a voice recording. */
export interface Attached {
  file: File
  recording?: VoiceRecording
}

/** What stands in the field. */
export interface Letter {
  text: string
  files: Attached[]
  /** What was not taken, in words: too many or too big a file, a microphone that failed. */
  notice: string | undefined
}

/** A message on its way, or one that did not go. */
export interface Outgoing {
  readonly id: number
  /** Goes with every try, however late: the server writes it once and lists the message under it. */
  key: string
  /** ISO: when it was sent. */
  readonly at: string
  readonly text: string
  readonly files: Attached[]
  /** The newest message and reply the server had then: what comes later stands after it. `undefined`: they were not read yet. */
  readonly after: { message: number; reply: number } | undefined
  /** `follow`: sent while others were going, it goes where the one before it went, `otherwise` if that one was taken away. */
  readonly to: Destination | 'follow'
  readonly otherwise: Destination
  /** What a new message takes along. */
  readonly about: Pick<SendBody, 'page' | 'path' | 'context'>
  /** What it answered in the field: goes back there with the words. */
  readonly quote: Quote | undefined
  /** Names of the files a reload has taken: it cannot go without them. */
  readonly lost: readonly string[]
  /** A reload gives back all that is left of it. */
  isKept: boolean
  isFailed: boolean
  /** Percent of the upload of the files. */
  percent: number
  error: unknown
  /** Chosen at the first try and kept: a repeat is the same write. */
  destination?: Destination
}

/** What a person has sent and the server has not written yet, in the order it goes. */
export interface Queue {
  person: string | undefined
  readonly items: Outgoing[]
  /** The message the one before went to, while the queue is not empty. */
  topic: number | undefined
}

export interface Draft {
  readonly field: Letter
  /** What the next message answers. */
  quote: Quote | undefined
  /** The page of a new message the person chose; without one, the page on the screen. */
  about: string | undefined
  /** Labels of the attached lines the person has taken away. */
  removed: string[]
  queue: Queue
}

const drafts = shallowReactive(new Map<string, Draft>())

const storageKey = (person: string): string => `nuxt-stack:voice:draft:${person}`

/* A full or forbidden storage only takes the memory of a reload away. Of what an earlier version kept, the words of the new message are
   taken and the rest is dropped. */
function restore(field: Letter, person: string): void {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(storageKey(person)) ?? 'null')
    if (isFields(kept) && typeof kept.text === 'string') field.text ||= kept.text
  } catch {
    /* Unreadable: the field starts empty. */
  }
  keep(field, person)
}

function keep({ text }: Letter, person: string): void {
  try {
    if (text === '') localStorage.removeItem(storageKey(person))
    else localStorage.setItem(storageKey(person), JSON.stringify({ text }))
  } catch {
    /* Kept in memory only. */
  }
}

/* What is sent and not written yet, each under a key of its own: tabs do not write over one another's. */
const queuePrefix = (person: string): string => `nuxt-stack:voice:sent:${person}:`

/* The tab a message on its way belongs to holds a lock of its name for as long as it lives. Another tab finds it taken and leaves the
   message alone; after a reload or a crash it is free. */
const letGo = new Map<string, () => void>()
function claim(key: string): Promise<boolean> {
  /* Only on a secure page. */
  const { locks } = navigator as Partial<Navigator>
  if (locks === undefined || letGo.has(key)) return Promise.resolve(true)
  return new Promise((resolve) => {
    const isMine = (lock: Lock | null): Promise<void> | undefined => {
      resolve(lock !== null)
      return lock === null ? undefined : new Promise((end) => letGo.set(key, end))
    }
    locks.request(`nuxt-stack:voice:sent:${key}`, { ifAvailable: true }, isMine).catch(() => resolve(true))
  })
}

function forgetSent({ key }: Pick<Outgoing, 'key'>, person: string | undefined): void {
  letGo.get(key)?.()
  letGo.delete(key)
  try {
    if (person !== undefined) localStorage.removeItem(queuePrefix(person) + key)
  } catch {
    /* Nothing was kept. */
  }
}

function keepSent(item: Outgoing, person: string | undefined): void {
  if (person === undefined) return
  const { key, at, text, after, to, otherwise, destination, about, quote, files, lost } = item
  const names = files.map(({ file, recording: said }) => (said ? 'голосовая запись' : file.name))
  void claim(key)
  try {
    localStorage.setItem(
      queuePrefix(person) + key,
      JSON.stringify({ at, text, after, to, otherwise, destination, about, quote, lost: [...lost, ...names] }),
    )
    item.isKept = files.length === 0
  } catch {
    item.isKept = false
  }
}

const isDestination = (value: unknown): value is Destination =>
  value === 'new' || (isFields(value) && typeof value.topic === 'number')
const isAbout = (value: unknown): value is Outgoing['about'] =>
  isFields(value) && typeof value.page === 'string' && typeof value.path === 'string' && Array.isArray(value.context)
const isAfter = (value: unknown): value is Outgoing['after'] =>
  isFields(value) && typeof value.message === 'number' && typeof value.reply === 'number'
const isQuote = (value: unknown): value is Quote =>
  isFields(value) &&
  typeof value.topic === 'number' &&
  typeof value.quoted === 'number' &&
  typeof value.words === 'string'

let last = 0

/* Of an earlier visit, not of a tab that lives. It failed, or its answer never came: the list of messages tells which (`settle`). */
async function restoreSent(person: string): Promise<Outgoing[]> {
  const items: Outgoing[] = []
  try {
    for (const [name, value] of Object.entries(localStorage)) {
      if (!name.startsWith(queuePrefix(person))) continue
      const kept: unknown = JSON.parse(String(value))
      if (!isFields(kept) || typeof kept.text !== 'string' || typeof kept.at !== 'string' || !isAbout(kept.about))
        continue
      items.push({
        id: ++last,
        key: name.slice(queuePrefix(person).length),
        at: kept.at,
        text: kept.text,
        files: [],
        lost: Array.isArray(kept.lost) ? kept.lost.map(String) : [],
        after: isAfter(kept.after) ? kept.after : undefined,
        to: isDestination(kept.to) ? kept.to : 'follow',
        otherwise: isDestination(kept.otherwise) ? kept.otherwise : 'new',
        ...(isDestination(kept.destination) && { destination: kept.destination }),
        about: kept.about,
        quote: isQuote(kept.quote) ? kept.quote : undefined,
        isKept: true,
        /* One that has not been tried only waited for those before it. */
        isFailed: isDestination(kept.destination),
        percent: 0,
        error: undefined,
      })
    }
  } catch {
    /* Forbidden or unreadable: what has been read so far. */
  }
  const isFree = await Promise.all(items.map(({ key }) => claim(key)))
  return items.filter((_, at) => isFree[at]).toSorted((one, other) => (one.at < other.at ? -1 : 1))
}

/* The browser asks in its own words. */
function ask(event: BeforeUnloadEvent): void {
  event.preventDefault()
  /* Chrome before 119 asks only for this. */
  event.returnValue = true
}

/* While something would be lost, leaving asks, and the package does not reload the tab by itself. */
let isGuarding = false
function guard(): void {
  if (isGuarding) return
  isGuarding = true
  const hold = Symbol('voice')
  effectScope(true).run(() => {
    watch(
      () =>
        recording.value !== undefined ||
        [...drafts.values()].some(
          ({ field, queue }) => field.files.length > 0 || queue.items.some(({ isKept }) => !isKept),
        ),
      (isHeld) => {
        if (isHeld) {
          holds.add(hold)
          window.addEventListener('beforeunload', ask)
        } else {
          holds.delete(hold)
          window.removeEventListener('beforeunload', ask)
        }
      },
      { immediate: true },
    )
  })
}

/** The draft of a person; without one (the summary has not come yet) it is kept in memory and goes over to the person who then appears. */
export function draftOf(person: string | undefined): Draft {
  guard()
  const owner = person ?? ''
  let draft = drafts.get(owner)
  if (draft === undefined) {
    const own = reactive<Draft>({
      field: { text: '', files: [], notice: undefined },
      quote: undefined,
      about: undefined,
      removed: [],
      queue: { person, items: [], topic: undefined },
    })
    draft = own
    drafts.set(owner, own)
    if (person !== undefined) {
      restore(own.field, person)
      void restoreSent(person).then((items) => own.queue.items.unshift(...items))
      /* Of no component: the panel goes, the draft stays. */
      effectScope(true).run(() => {
        watch(
          () => own.field.text,
          () => keep(own.field, person),
        )
      })
    }
  }
  const unnamed = drafts.get('')
  if (person !== undefined && unnamed !== undefined) {
    drafts.delete('')
    draft.field.text ||= unnamed.field.text
    if (draft.field.files.length === 0) draft.field.files = unnamed.field.files
    /* The queue that may be going right now stays the one. */
    unnamed.queue.items.unshift(...draft.queue.items)
    draft.queue = unnamed.queue
    draft.queue.person = person
    for (const item of draft.queue.items) if (!item.isKept) keepSent(item, person)
  }
  return draft
}

async function write(item: Outgoing, destination: Destination, person: string | undefined): Promise<VoiceMessage> {
  const url = destination === 'new' ? '/api/voice/messages' : `/api/voice/messages/${destination.topic}/replies`
  const words =
    destination === 'new'
      ? { text: item.text, ...item.about }
      : {
          text: item.text,
          /* The server keeps them when the person has moved to another page than the message is about. */
          page: item.about.page,
          path: item.about.path,
          ...(destination.quoted !== undefined && { quoted: destination.quoted }),
        }
  return uploadFiles(
    item.files.map(({ file }) => file),
    {
      ticket: (file) => request<UploadTicket>('/api/voice/files', { method: 'POST', body: file }),
      save: async (keys) => {
        const files: SentFile[] = keys.map((key, at) => {
          const { recording: said } = item.files[at]!
          return said ? { key, recording: said } : { key }
        })
        const headers = { [KEY_HEADER]: item.key }
        try {
          return await request<VoiceMessage>(url, { method: 'POST', headers, body: { ...words, files } })
        } catch (error) {
          /* A refusal is the outcome of its key: the next try is another one. */
          if (isOutcome(error)) {
            forgetSent(item, person)
            item.key = newKey()
            keepSent(item, person)
          }
          throw error
        }
      },
      onProgress: (percent) => {
        item.percent = percent
      },
    },
  )
}

/* The written message takes its place in the list at once; the list is then read again. */
function put(client: QueryClient, message: VoiceMessage): void {
  client.setQueryData<VoiceMessage[]>(voiceKeys.messages, (list) => {
    if (!list) return undefined
    return list.some(({ id }) => id === message.id)
      ? list.map((one) => (one.id === message.id ? message : one))
      : [message, ...list]
  })
  void readAfterWrite(client, voiceKeys.messages)
}

/* Another person in the tab: what this one has sent does not go under their name. */
function isOwn({ person }: Queue, client: QueryClient): boolean {
  const current = client.getQueryData<VoiceSummary>(voiceKeys.summary)?.person
  return person === undefined || current === undefined || current === person
}

const running = new WeakSet<Queue>()

/** The first that can go; one that has lost its files stands aside. */
export const headOf = ({ items }: Queue): Outgoing | undefined => items.find(({ lost: gone }) => gone.length === 0)

function take(queue: Queue, item: Outgoing): void {
  const at = queue.items.findIndex(({ id }) => id === item.id)
  if (at >= 0) queue.items.splice(at, 1)
  forgetSent(item, queue.person)
}

/* One at a time, in their order. A failed one stays at the head and those behind wait for it: going past it would put them into the feed,
   or into another message, before what they were said after. */
async function pump(queue: Queue, client: QueryClient): Promise<void> {
  if (running.has(queue)) return
  running.add(queue)
  try {
    for (;;) {
      const head = headOf(queue)
      if (head === undefined || head.isFailed || !isOwn(queue, client)) return
      const followed: Destination = queue.topic === undefined ? head.otherwise : { topic: queue.topic }
      if (head.destination === undefined) {
        head.destination = head.to === 'follow' ? followed : head.to
        keepSent(head, queue.person)
      }
      try {
        /* oxlint-disable-next-line no-await-in-loop -- in their order */
        const message = await write(head, head.destination, queue.person)
        queue.topic = message.id
        take(queue, head)
        release(head.files)
        put(client, message)
      } catch (error) {
        head.error = error instanceof Object ? markRaw(error) : error
        head.isFailed = true
      }
    }
  } finally {
    running.delete(queue)
    if (queue.items.length === 0) queue.topic = undefined
  }
}

/** Sends what stands in the field and leaves it empty for the next one. */
export function send(
  draft: Draft,
  where: Pick<Outgoing, 'to' | 'otherwise' | 'about' | 'after'>,
  client: QueryClient,
): void {
  const { field, queue, quote } = draft
  queue.items.push({
    ...where,
    id: ++last,
    key: newKey(),
    at: new Date().toISOString(),
    text: field.text.trim(),
    files: field.files,
    quote,
    lost: [],
    isKept: false,
    isFailed: false,
    percent: 0,
    error: undefined,
  })
  keepSent(queue.items.at(-1)!, queue.person)
  Object.assign(field, { text: '', files: [], notice: undefined })
  Object.assign(draft, { quote: undefined, about: undefined, removed: [] })
  void pump(queue, client)
}

/** Tries the failed one again, then those behind it. */
export function retry(queue: Queue, client: QueryClient): void {
  const head = headOf(queue)
  if (head === undefined) return
  head.isFailed = false
  head.error = undefined
  void pump(queue, client)
}

/** Gives a failed one up; those behind it go on. */
export function discard(queue: Queue, gone: Outgoing, client: QueryClient): void {
  take(queue, gone)
  release(gone.files)
  void pump(queue, client)
}

/** Puts one that did not go back into the field, before what stands there. */
export function rewrite(draft: Draft, item: Outgoing, client: QueryClient): void {
  const { field, queue } = draft
  if (item.files.length + field.files.length > FILES_MAX) {
    field.notice = `Не больше ${fileCount(FILES_MAX)} вместе: сначала отправьте то, что в поле`
    return
  }
  take(queue, item)
  field.text = [item.text, field.text].filter(Boolean).join('\n')
  field.files = [...item.files, ...field.files]
  draft.quote ??= item.quote
  void pump(queue, client)
}

/** Takes away those that did not go by the word of the tab and stand in the list: the answer was lost, the message was not. What waited for
 *  them goes on, and so does what an earlier visit has left untried. */
export function settle(queue: Queue, messages: readonly VoiceMessage[], client: QueryClient): void {
  const written = new Map(
    messages.flatMap(({ id, key, replies }) => [key, ...replies.map((reply) => reply.key)].map((one) => [one, id])),
  )
  const arrived = queue.items.filter(({ key, isFailed }) => isFailed && written.has(key))
  for (const item of arrived) {
    queue.topic = written.get(item.key)
    take(queue, item)
    release(item.files)
  }
  void pump(queue, client)
}

/** Takes into the field the files that fit; what does not is told at once in words, and the good ones stay. */
export function addFiles(field: Letter, files: Iterable<File>): void {
  const taken = [...field.files]
  let total = taken.reduce((sum, { file }) => sum + file.size, 0)
  const refused: string[] = []
  let beyond = 0
  let heavy = 0
  for (const file of files) {
    if (file.size === 0) refused.push(`Файл «${file.name}» пустой`)
    else if (file.size > FILE_MAX_MB * MB) refused.push(`Файл «${file.name}» больше ${FILE_MAX_MB} МБ`)
    else if (taken.length >= FILES_MAX) beyond += 1
    else if (total + file.size > FILES_MAX_MB * MB) heavy += 1
    else {
      taken.push({ file })
      total += file.size
    }
  }
  if (beyond > 0) refused.push(`Не больше ${fileCount(FILES_MAX)} в одном сообщении, не поместилось ещё ${beyond}`)
  if (heavy > 0) refused.push(`Всё вместе не больше ${FILES_MAX_MB} МБ, не поместилось ещё ${heavy}`)
  field.files = taken
  field.notice = refused.join('. ') || undefined
}

/** The files a paste brings; none when text comes too: some programs put a picture of the copied text beside it. */
export function pastedFiles({ clipboardData }: ClipboardEvent): File[] {
  if (!clipboardData || clipboardData.types.includes('text/plain')) return []
  return Array.from(clipboardData.files, (file) =>
    file.name === 'image.png' ? new File([file], 'Снимок экрана.png', { type: file.type }) : file,
  )
}

export const isFileDrag = ({ dataTransfer }: DragEvent): boolean => dataTransfer?.types.includes('Files') === true

export function removeFile(field: Letter, gone: Attached): void {
  release([gone])
  field.files = field.files.filter((one) => one.file !== gone.file)
  field.notice = undefined
}
