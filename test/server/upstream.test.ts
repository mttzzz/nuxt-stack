import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { UPSTREAM_BUN_ENTRY } from '../../src/server/upstream.ts'

/* DRIFT GUARD. The package entry repeats the Nitro entry by hand, and it will not learn of an upstream change
   by itself. Red after a nitro bump: read what changed there, port what is needed into `src/server`, verify
   the differences listed in the header of `entry.ts` and update the fingerprint. */

const read = (path: string): Promise<string> =>
  Bun.file(join(import.meta.dirname, '..', '..', 'node_modules', 'nitro', path)).text()

test('вход `bun` в Nitro — тот, с которым сверен вход пакета', async () => {
  const digest = createHash('sha256')
    .update(await read(UPSTREAM_BUN_ENTRY.path))
    .digest('hex')

  expect(digest).toBe(UPSTREAM_BUN_ENTRY.sha256)
})

/* `resolveHooks` from `websocket.ts` repeats this internal Nitro function. */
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
