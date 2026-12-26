/* WHAT A PERSON HAS WRITTEN AND NOT SENT YET. It outlives the panel and the menu that drew it: the words survive closing and a reload,
   chosen files closing, and a send goes on while the panel is shut. */

import { effectScope, reactive, shallowReactive, watch } from 'vue'

import { isFields } from '../errors/fields.ts'
import type { SendBody } from './types.ts'

export interface Draft {
  text: string
  /** «О какой странице»: the choice of the person; without one, the page on the screen. */
  about: string | undefined
  files: File[]
  /** Labels of the lines of «Приложится само» the person has taken away. */
  removed: string[]
  isSending: boolean
  /** Why the last send failed. */
  error: unknown
  /** Percent of the upload of the files. */
  percent: number
  /** What was sent last and not confirmed: the same message goes again with the same words around it, and so under the same key. */
  attempt: { mark: string; body: Omit<SendBody, 'files'> } | undefined
  /** «Дописать…», by the id of the message. */
  readonly replies: Map<number, string>
  readonly replying: Set<number>
  readonly replyErrors: Map<number, unknown>
}

const drafts = new Map<string, Draft>()

const storageKey = (person: string): string => `nuxt-stack:voice:draft:${person}`

/* A full or forbidden storage only takes the memory of a reload away. */
function restore(draft: Draft, person: string): void {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(storageKey(person)) ?? 'null')
    if (!isFields(kept)) return
    if (typeof kept.text === 'string') draft.text ||= kept.text
    for (const entry of Array.isArray(kept.replies) ? (kept.replies as unknown[]) : []) {
      const [id, text] = Array.isArray(entry) ? (entry as unknown[]) : []
      if (typeof id === 'number' && typeof text === 'string') draft.replies.set(id, text)
    }
  } catch {
    /* Unreadable: the draft starts empty. */
  }
}

function keep({ text, replies }: Draft, person: string): void {
  const written = [...replies].filter(([, words]) => words !== '')
  try {
    if (text === '' && written.length === 0) localStorage.removeItem(storageKey(person))
    else localStorage.setItem(storageKey(person), JSON.stringify({ text, replies: written }))
  } catch {
    /* Kept in memory only. */
  }
}

/** The draft of a person; without one (the summary has not come yet) it is kept in memory and goes over to the person who then appears. */
export function draftOf(person: string | undefined): Draft {
  const owner = person ?? ''
  let draft = drafts.get(owner)
  if (draft === undefined) {
    draft = reactive<Draft>({
      text: '',
      about: undefined,
      files: [],
      removed: [],
      isSending: false,
      error: undefined,
      percent: 0,
      attempt: undefined,
      replies: new Map(),
      replying: shallowReactive(new Set()),
      replyErrors: shallowReactive(new Map()),
    })
    drafts.set(owner, draft)
    if (person !== undefined) {
      const own = draft
      restore(own, person)
      /* Of no component: the panel goes, the draft stays. */
      effectScope(true).run(() => {
        watch(
          () => [own.text, ...own.replies],
          () => keep(own, person),
          { deep: true },
        )
      })
    }
  }
  const unnamed = drafts.get('')
  if (person !== undefined && unnamed !== undefined) {
    drafts.delete('')
    draft.text ||= unnamed.text
    if (draft.files.length === 0) draft.files = unnamed.files
  }
  return draft
}
