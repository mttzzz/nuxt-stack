/* What a reload has left, where all notices stand: for a form that is not drawn by the package, for one out of sight, for a closed window. */

import { useToast } from '@nuxt/ui/composables/useToast'
import { watch } from 'vue'

import { say } from '../../words/keep/index.ts'
import type { Late } from '../keepers.ts'
import type { KeptWork } from '../types.ts'

const ID = 'nuxt-stack-kept'
/* It only informs. */
const READ_MS = 30_000

export function drawNotice(work: KeptWork, { isQuestion, wordsOf }: Late): () => void {
  const toast = useToast()
  let shown: string | undefined
  let count = 0
  const erase = (): void => {
    if (shown !== undefined) toast.remove(shown)
    shown = undefined
  }
  const stop = watch(
    () => wordsOf(work),
    (words) => {
      /* A press on one of its buttons closes it, so what comes after is another one. */
      erase()
      const [first, ...rest] = words
      if (first === undefined) return
      count += 1
      shown = `${ID}-${String(count)}`
      const more = [...(first.title ? [say.check] : []), ...rest.map(({ text }) => text)]
      toast.add({
        id: shown,
        title: first.title ?? first.text,
        ...(more.length > 0 && { description: more.join(' ') }),
        color: 'neutral',
        duration: isQuestion(work) ? 0 : READ_MS,
        actions: words.flatMap(({ ways }) => ways).map(({ label, go }) => ({ label, onClick: go })),
      })
    },
    { immediate: true },
  )
  return () => {
    stop()
    erase()
  }
}

/** About windows that are closed: once, until one of them is opened or the page is left. */
export function drawLeft({ leftClosed }: Late): void {
  const left = leftClosed()
  if (left.length === 0) return
  const toast = useToast()
  const titlesOf = (isSent: boolean): string =>
    [...new Set(left.filter((one) => one.isSent === isSent).map(({ title }) => title))].join('», «')
  const [sent, unfinished] = [titlesOf(true), titlesOf(false)]
  const lines = [
    ...(sent === '' ? [] : [say.sentAbout(sent), say.check]),
    ...(unfinished === '' ? [] : [say.unfinishedAbout(unfinished), say.reopen]),
  ]
  toast.add({ id: ID, title: lines[0], description: lines.slice(1).join(' '), color: 'neutral', duration: READ_MS })
  const stop = watch(
    () => leftClosed().length < left.length,
    (isFound) => {
      if (!isFound) return
      toast.remove(ID)
      stop()
    },
  )
}
