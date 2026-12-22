import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { UPSTREAM_BUN_ENTRY } from '../../src/server/upstream.ts'

/* СТОРОЖ ДРЕЙФА. Вход пакета повторяет вход Nitro руками, и о правке апстрима он сам не узнает. Красный после бампа nitro —
   прочитайте, что там поменялось, перенесите нужное в `src/server`, сверьте отличия в шапке `entry.ts` и обновите отпечаток. */

const read = (path: string): Promise<string> =>
  Bun.file(join(import.meta.dirname, '..', '..', 'node_modules', 'nitro', path)).text()

test('вход `bun` в Nitro — тот, с которым сверен вход пакета', async () => {
  const digest = createHash('sha256')
    .update(await read(UPSTREAM_BUN_ENTRY.path))
    .digest('hex')

  expect(digest).toBe(UPSTREAM_BUN_ENTRY.sha256)
})

/* Эту внутреннюю функцию Nitro повторяет `resolveHooks` из `websocket.ts`. */
const RESOLVE_HOOKS = `
async function resolveWebsocketHooks(req) {
	const res = await serverFetch(req);
	const carrier = req;
	const hooks = res.crossws ?? carrier[kWebSocketHooks] ?? carrier.context?.[kWebSocketHooks];
	if (hooks && (res.ok || res.status === 101 || res.status === 426)) return hooks;
	return { upgrade: () => res };
}`

test('поиск хуков сокета в Nitro — тот, с которым сверен websocket.ts', async () => {
  const [code] =
    /\nasync function resolveWebsocketHooks\(.*?\n\}/su.exec(await read('dist/runtime/internal/app.mjs')) ?? []

  expect(code).toBe(RESOLVE_HOOKS)
})
