/* WHAT A PERSON HAS WRITTEN, ATTACHED AND SAID, AND WHAT IS ON ITS WAY. It outlives the panel and the menu that drew it: the words of the
   field survive closing and a reload, files and recordings closing; what is sent goes one after another while the panel is shut. While
   anything would be lost, leaving the page asks first. */

import type { QueryClient } from '@tanstack/vue-query'
import { effectScope, markRaw, reactive, shallowReactive, watch } from 'vue'

import { isFields } from '../errors/fields.ts'
import { useOperation } from '../operations/client.ts'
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
  isFailed: boolean
  /** Percent of the upload of the files. */
  percent: number
  error: unknown
  /** Chosen at the first try and kept: a repeat is the same write under the same key. */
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
        [...drafts.values()].some(({ field, queue }) => field.files.length > 0 || queue.items.length > 0),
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
    if (draft.queue.items.length === 0) {
      draft.queue = unnamed.queue
      draft.queue.person = person
    }
  }
  return draft
}

/* One key for each message: two with the same words are two messages. */
const { run } = useOperation()

async function write(item: Outgoing, destination: Destination): Promise<VoiceMessage> {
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
      save: (keys) => {
        const files: SentFile[] = keys.map((key, at) => {
          const { recording: said } = item.files[at]!
          return said ? { key, recording: said } : { key }
        })
        return run<VoiceMessage>(url, { query: { n: item.id }, body: { ...words, files } })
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

/* One at a time, in their order. A failed one stays at the head and those behind wait for it: going past it would put them into the feed,
   or into another message, before what they were said after. */
async function pump(queue: Queue, client: QueryClient): Promise<void> {
  if (running.has(queue)) return
  running.add(queue)
  try {
    for (;;) {
      const [head] = queue.items
      if (head === undefined || head.isFailed || !isOwn(queue, client)) return
      const followed: Destination = queue.topic === undefined ? head.otherwise : { topic: queue.topic }
      head.destination ??= head.to === 'follow' ? followed : head.to
      try {
        /* oxlint-disable-next-line no-await-in-loop -- in their order */
        const message = await write(head, head.destination)
        queue.topic = message.id
        queue.items.shift()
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

let last = 0

/** Sends what stands in the field and leaves it empty for the next one. */
export function send(
  draft: Draft,
  where: Pick<Outgoing, 'to' | 'otherwise' | 'about' | 'after'>,
  client: QueryClient,
): void {
  const { field, queue } = draft
  queue.items.push({
    ...where,
    id: ++last,
    at: new Date().toISOString(),
    text: field.text.trim(),
    files: field.files,
    isFailed: false,
    percent: 0,
    error: undefined,
  })
  Object.assign(field, { text: '', files: [], notice: undefined })
  Object.assign(draft, { quote: undefined, about: undefined, removed: [] })
  void pump(queue, client)
}

/** Tries the failed one again, then those behind it. */
export function retry(queue: Queue, client: QueryClient): void {
  const [head] = queue.items
  if (head === undefined) return
  head.isFailed = false
  head.error = undefined
  void pump(queue, client)
}

/** Gives a failed one up; those behind it go on. */
export function discard(queue: Queue, gone: Outgoing, client: QueryClient): void {
  const at = queue.items.findIndex(({ id }) => id === gone.id)
  if (at < 0) return
  queue.items.splice(at, 1)
  release(gone.files)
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
