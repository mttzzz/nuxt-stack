/* A TAB LEFT FOR DAYS stays on the build it was opened with: nobody looks at it, so nobody reloads it, and a cure never
   reaches it. Out of sight, with nothing in it to lose, it loads itself anew, at most twice a day whatever is rolled out. */
import { holds, state } from '../state.ts'
import { BUILD_HEADER, type BuildWatch } from '../watch.ts'

const OLD_MS = 12 * 3_600_000
const HIDDEN_MS = 10 * 60_000
/* Asked once a minute: all the tabs of a portal are spread over half an hour. */
const CHANCE = 1 / 30

interface Retiring {
  watch: Pick<BuildWatch, 'poll' | 'newBuild'>
  isSaving: () => boolean
  request: (url: string, init: RequestInit) => Promise<Response>
  reload: () => void
}

/** Answers the call to be made once a minute, and the one for a move to another page. */
export function retiring({ watch, isSaving, request, reload }: Retiring): {
  tick: () => Promise<void>
  moved: () => void
} {
  const openedAt = Date.now()
  let hiddenAt = openedAt
  /* Something was typed or chosen on this page: saved or not, it is not ours to say. */
  let isTouched = false
  document.addEventListener('visibilitychange', () => {
    hiddenAt = Date.now()
  })
  document.addEventListener('input', () => (isTouched = true), { capture: true, passive: true })

  const isForgotten = (): boolean =>
    document.visibilityState === 'hidden' &&
    Date.now() - hiddenAt >= HIDDEN_MS &&
    !isTouched &&
    !isSaving() &&
    holds.size === 0 &&
    document.querySelector('[role="dialog"],[role="alertdialog"]') === null &&
    [...document.querySelectorAll<HTMLMediaElement>('audio,video')].every(({ paused }) => paused) &&
    state.options?.canReload?.('hidden') !== false

  return {
    async tick() {
      if (Date.now() - openedAt < OLD_MS || Math.random() >= CHANCE || !isForgotten()) return
      await watch.poll()
      const build = watch.newBuild()
      if (build === undefined) return
      /* A computer that has woken for a minute may have no network yet: a reload would leave an error page behind. */
      const page = await request(location.pathname + location.search, { method: 'HEAD', cache: 'no-store' }).catch(
        () => undefined,
      )
      if (page?.headers.get(BUILD_HEADER) === build && isForgotten()) reload()
    },
    moved() {
      isTouched = false
    },
  }
}
