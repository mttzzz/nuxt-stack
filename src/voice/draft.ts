/* WHAT A PERSON HAS WRITTEN, ATTACHED AND SAID AND NOT SENT YET. It outlives the panel and the menu that drew it: the words survive closing
   and a reload, files and recordings closing, and a send goes on while the panel is shut. While files or a recording lie unsent, leaving the
   page asks first. */

import { effectScope, markRaw, reactive, shallowReactive, watch } from 'vue'

import { isFields } from '../errors/fields.ts'
import { uploadFiles } from '../uploads/client.ts'
import type { UploadTicket } from '../uploads/rules.ts'
import { holds } from '../version/state.ts'
import { fileCount, MB } from './amounts.ts'
import { request } from './client.ts'
import { recording } from './recording-state.ts'
import { release } from './thumbs.ts'
import { FILE_MAX_MB, FILES_MAX, FILES_MAX_MB, type SendBody, type SentFile, type VoiceRecording } from './types.ts'

/** A file of a letter; with `recording`, a voice recording. */
export interface Attached {
  file: File
  recording?: VoiceRecording
}

/** One message being written: the new one, or «Дописать…» to a sent one. */
export interface Letter {
  text: string
  files: Attached[]
  isSending: boolean
  /** Percent of the upload of the files. */
  percent: number
  /** Why the last send failed. */
  error: unknown
  /** What was not taken, in words: too many or too big a file, a microphone that failed. */
  notice: string | undefined
}

export interface Draft {
  readonly letter: Letter
  /** «О какой странице»: the choice of the person; without one, the page on the screen. */
  about: string | undefined
  /** Labels of the lines of «Приложится само» the person has taken away. */
  removed: string[]
  /** What was sent last and not confirmed: the same message goes again with the same words around it, and so under the same key. */
  attempt: { mark: string; body: Omit<SendBody, 'files'> } | undefined
  /** «Дописать…», by the id of the message. */
  readonly replies: Map<number, Letter>
}

const blank = (): Letter => ({
  text: '',
  files: [],
  isSending: false,
  percent: 0,
  error: undefined,
  notice: undefined,
})

const drafts = shallowReactive(new Map<string, Draft>())

/** The letter of «Дописать…» to a message. */
export function replyOf(draft: Draft, id: number): Letter {
  let letter = draft.replies.get(id)
  if (letter === undefined) {
    draft.replies.set(id, blank())
    letter = draft.replies.get(id)!
  }
  return letter
}

const lettersOf = ({ letter, replies }: Draft): Letter[] => [letter, ...replies.values()]

const storageKey = (person: string): string => `nuxt-stack:voice:draft:${person}`

/* A full or forbidden storage only takes the memory of a reload away. */
function restore(draft: Draft, person: string): void {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(storageKey(person)) ?? 'null')
    if (!isFields(kept)) return
    if (typeof kept.text === 'string') draft.letter.text ||= kept.text
    for (const entry of Array.isArray(kept.replies) ? (kept.replies as unknown[]) : []) {
      const [id, text] = Array.isArray(entry) ? (entry as unknown[]) : []
      if (typeof id === 'number' && typeof text === 'string') replyOf(draft, id).text ||= text
    }
  } catch {
    /* Unreadable: the draft starts empty. */
  }
}

function keep({ letter, replies }: Draft, person: string): void {
  const written = [...replies].flatMap(([id, { text }]) => (text === '' ? [] : [[id, text]]))
  try {
    if (letter.text === '' && written.length === 0) localStorage.removeItem(storageKey(person))
    else localStorage.setItem(storageKey(person), JSON.stringify({ text: letter.text, replies: written }))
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

/* While files or a recording would be lost, leaving asks, and the package does not reload the tab by itself. */
let isGuarding = false
function guard(): void {
  if (isGuarding) return
  isGuarding = true
  const hold = Symbol('voice')
  effectScope(true).run(() => {
    watch(
      () =>
        recording.value !== undefined ||
        [...drafts.values()].some((draft) => lettersOf(draft).some(({ files }) => files.length > 0)),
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
      letter: blank(),
      about: undefined,
      removed: [],
      attempt: undefined,
      replies: new Map(),
    })
    draft = own
    drafts.set(owner, own)
    if (person !== undefined) {
      restore(own, person)
      /* Of no component: the panel goes, the draft stays. */
      effectScope(true).run(() => {
        watch(
          () => [own.letter.text, ...Array.from(own.replies.values(), ({ text }) => text)],
          () => keep(own, person),
        )
      })
    }
  }
  const unnamed = drafts.get('')
  if (person !== undefined && unnamed !== undefined) {
    drafts.delete('')
    draft.letter.text ||= unnamed.letter.text
    if (draft.letter.files.length === 0) draft.letter.files = unnamed.letter.files
  }
  return draft
}

/** Takes into the letter the files that fit; what does not is told at once in words, and the good ones stay. */
export function addFiles(letter: Letter, files: Iterable<File>): void {
  const taken = [...letter.files]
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
  letter.files = taken
  letter.notice = refused.join('. ') || undefined
}

/** The files a paste brings; none when text comes too: some programs put a picture of the copied text beside it. */
export function pastedFiles({ clipboardData }: ClipboardEvent): File[] {
  if (!clipboardData || clipboardData.types.includes('text/plain')) return []
  return Array.from(clipboardData.files, (file) =>
    file.name === 'image.png' ? new File([file], 'Снимок экрана.png', { type: file.type }) : file,
  )
}

export const isFileDrag = ({ dataTransfer }: DragEvent): boolean => dataTransfer?.types.includes('Files') === true

export function removeFile(letter: Letter, gone: Attached): void {
  release([gone])
  letter.files = letter.files.filter((one) => one.file !== gone.file)
  letter.notice = undefined
}

/**
 * Uploads what the letter carries and writes it. A failed send keeps everything, and what has arrived does not travel again; a written one
 * empties the letter.
 */
export async function deliver<Saved>(
  letter: Letter,
  save: (files: SentFile[]) => Promise<Saved>,
): Promise<Saved | undefined> {
  const carried = [...letter.files]
  letter.isSending = true
  letter.error = undefined
  letter.percent = 0
  try {
    const saved = await uploadFiles(
      carried.map(({ file }) => file),
      {
        ticket: (file) => request<UploadTicket>('/api/voice/files', { method: 'POST', body: file }),
        save: (keys) =>
          save(
            keys.map((key, at) => {
              const { recording: said } = carried[at]!
              return said ? { key, recording: said } : { key }
            }),
          ),
        onProgress: (percent) => {
          letter.percent = percent
        },
      },
    )
    release(carried)
    Object.assign(letter, { text: '', files: [], notice: undefined })
    return saved
  } catch (error) {
    letter.error = error instanceof Object ? markRaw(error) : error
    return undefined
  } finally {
    letter.isSending = false
  }
}
