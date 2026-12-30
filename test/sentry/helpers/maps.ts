import { SourceMap } from 'node:module'
import { join } from 'node:path'

import type { FakeSentry, SentryEvent } from './fake-sentry.ts'

const debugIdOf = (code: string): string => /sentry-dbid-(?<id>[\da-f-]{36})/u.exec(code)!.groups!.id!

/** The scripts a store has got, by debug id. */
export function uploadedScripts(store: FakeSentry): Map<string, string> {
  const scripts = store.uploaded().filter(({ name }) => name.endsWith('.js'))
  return new Map(scripts.map(({ text }) => [debugIdOf(text), text]))
}

/** The scripts that run, of the server and of the browser, by debug id. */
export async function runningScripts(dir: string): Promise<Map<string, string>> {
  const files = [
    ...new Bun.Glob('{server,public}/**/*.{js,mjs}').scanSync({ cwd: join(dir, '.output'), absolute: true }),
  ]
  const texts = await Promise.all(files.map((file) => Bun.file(file).text()))
  return new Map(texts.filter((text) => text.includes('sentry-dbid-')).map((text) => [debugIdOf(text), text]))
}

/** A place in the source by the uploaded map: `file` and the text of the line, as the store would show it. */
export function originalPlace(store: FakeSentry, debugId: string, line: number, column: number) {
  const maps = store.uploaded().filter(({ name }) => name.endsWith('.map'))
  const map = maps.map(({ text }) => JSON.parse(text)).find(({ debug_id }) => debug_id === debugId)
  const entry = new SourceMap(map).findEntry(line - 1, column - 1)
  if (!('originalSource' in entry)) throw new Error(`${debugId}:${line}:${column} is not in the map`)
  const source: string = map.sourcesContent[map.sources.indexOf(entry.originalSource)]
  return { file: entry.originalSource, text: source.split('\n')[entry.originalLine]!.trim() }
}

/** Where the store would show the error: the last frame of the event. The file is found by its name, character for character. */
export function shownPlace(store: FakeSentry, { exception, debug_meta }: SentryEvent) {
  const { filename, lineno, colno } = exception!.values.at(-1)!.stacktrace!.frames!.at(-1)!
  const image = debug_meta?.images?.find(({ code_file }) => code_file === filename)
  if (image?.debug_id === undefined) throw new Error(`no debug id for ${filename}`)
  return originalPlace(store, image.debug_id, lineno!, colno!)
}
