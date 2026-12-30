import type { Breadcrumb, Event, Exception } from '@sentry/core'
import { defineNuxtPlugin } from 'nuxt/app'
import type { ComponentPublicInstance } from 'vue'

import { ignoreErrors } from '#nuxt-stack/sentry/config'

import { addressBehind, bareEvent, breadcrumbData, browserEvent, lineTitle } from './utils/browser-event.ts'
import { documentUrl } from './utils/foreign-code.ts'
import { attempt } from './utils/log-call.ts'
import { createLogThrottle } from './utils/log-throttle.ts'
import { outlet, type Problem } from './utils/outlet.ts'
import { watch } from './utils/watch.ts'

/* THE REPORTER OF THE TAB: collects what broke and hands it to the script from <head> (../build/early-beacon.ts), which cuts the secrets out and
   sends. The whole of it is in the page's first file: it weighs less than a separate file would cost in code. */

/* A fault that comes again and again: every row of a table throws, a poll fails all night. */
const REPEAT_MS = 10 * 60_000
/* Wrappers of `fetch` alone take five, and the caller must be among them. */
const KEY_FRAMES = 8

/** What broke, why, on whose call and in whose words: a different fault must not pass for one that was told. The rest of the stack does not
 *  count: one cell of a table is rendered by many roads. */
function faultOf({ message, exception, threads, fingerprint }: Event, { line, thrown }: Problem): string {
  const values = [...(exception?.values ?? []), ...(threads?.values ?? [])]
  const chain = values.map(({ type, value, stacktrace }: Exception) => [
    type,
    value,
    stacktrace?.frames?.slice(-KEY_FRAMES),
  ])
  return JSON.stringify([message, chain, line?.tag, line?.message, addressBehind(thrown), fingerprint])
}

/* In a production build Vue names the place with a code: https://vuejs.org/error-reference/#runtime-m */
function vueContext(instance: ComponentPublicInstance | null | undefined, info: string | undefined) {
  if (info === undefined) return undefined
  const { name, __name }: { name?: string; __name?: string } = instance?.$options ?? {}
  return { vue: { componentName: `<${name ?? __name ?? 'Anonymous'}>`, lifecycleHook: info.split('#').pop() } }
}

/* Before the others: their failures are reported too, and of the hooks of an error the first one names the component. */
export default defineNuxtPlugin({
  name: 'nuxt-stack:sentry',
  enforce: 'pre',
  setup(nuxtApp) {
    /* No sender means the script from <head> decided the document stays silent: a test stand or a disabled route. The decision is made
       once per document; navigation inside the SPA does not change it. */
    const { __nuxtStackSentry: sender } = window
    if (!sender) return

    /* V8 keeps 10 frames, and console wrappers take almost all of them: the call site would not get into the event. */
    Error.stackTraceLimit = 50

    const documentUrls = new Set([documentUrl(location.href)])
    const seen = new WeakSet<object>()
    const isDue = createLogThrottle(REPEAT_MS)

    function note({ data, ...breadcrumb }: Breadcrumb): void {
      sender!.note({ ...breadcrumb, data: data && breadcrumbData(data) })
    }

    function take(problem: Problem): void {
      const { level, thrown, line } = problem
      if (line?.tag !== undefined) {
        const { tag, args } = line
        note({
          category: tag,
          level,
          message: lineTitle(problem, sender!.clean),
          data: args.length > 0 ? { args } : undefined,
        })
      }
      /* One error comes by several roads: Vue tells about it both by its hook and through the console. */
      const isObject = typeof thrown === 'object' && thrown !== null
      if (isObject && seen.has(thrown)) return
      const event = browserEvent(problem, { ignoreErrors, documentUrls, clean: sender!.clean })
      if (event === undefined) return
      if (isObject) seen.add(thrown)
      if (isDue(faultOf(event, problem)) !== undefined) sender!.event(event)
    }

    /* The reporter itself has failed on what it was given: what can still be had of it goes, and what failed. */
    function takeBare(problem: Problem, failure: unknown): void {
      const event = bareEvent(problem, failure)
      if (isDue(JSON.stringify(event)) !== undefined) sender!.event(event)
    }

    /* The values are foreign: a getter that throws must not reach whoever wrote the line, one that writes a line itself must not start a loop. */
    let isBusy = false
    const quietly =
      <T>(run: (value: T) => void, failed?: (value: T, failure: unknown) => void) =>
      (value: T): void => {
        if (isBusy) return
        isBusy = true
        try {
          run(value)
        } catch (failure) {
          attempt(() => failed?.(value, failure))
        } finally {
          isBusy = false
        }
      }

    outlet.take = quietly(take, takeBare)
    nuxtApp.hook('app:error', (thrown) => outlet.take!({ level: 'error', thrown }))
    nuxtApp.hook('vue:error', (thrown, instance, info) =>
      outlet.take!({ level: 'error', thrown, contexts: vueContext(instance, info) }),
    )
    watch({ take: outlet.take, note: quietly(note), moved: () => documentUrls.add(documentUrl(location.href)) })
  },
})
