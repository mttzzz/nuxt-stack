import { defineGuard } from './guard.ts'
import { findCalls } from './source.ts'

/**
 * A shared run saves nothing while each of those who wait for it has a session read for him alone: of 1,500 tabs with one list, a change a
 * second kept 10.3 connections of a pool of ten busy, with one reading of all sessions 1.3.
 */
export const liveReadsGuard = defineGuard('Live reads', (project) => ({
  'where readers share a run, their sessions are read together'() {
    const files = project.files('server/**/*.ts')
    const isLive = files.some((file) => findCalls(project.source(file), /\bdefineLiveRead\s*\(/gu).length > 0)
    if (!isLive) return []
    return files.flatMap((file) =>
      findCalls(project.source(file), /\bdefineSessionPlugin\s*\(/gu)
        .filter(({ args }) => !/\breadMany\b/u.test(args[0] ?? ''))
        .map(
          ({ line }) =>
            `${file}:${String(line)}: defineLiveRead without readMany: every waiting reader costs a reading of a session (10.3 connections against 1.3 for 1,500 tabs) — readMany: sessionsTogether(auth, …) from /better-auth`,
        ),
    )
  },
}))
