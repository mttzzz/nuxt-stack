/* THE READS of the copies. The first view of a list asks for some fifty small ones at once: those that arrive together are read by one
   query and their session by one read, and the small copies stay in the memory of the pod for a minute. */

import { inArray, sql } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'

import { authenticate } from '../access/server/index.ts'
import { assignSession, requestSession, type SessionState } from '../access/server/session.ts'
import { images, owners } from './schema.ts'
import type { AvatarDatabase } from './store.ts'

const CACHE_BYTES = 8 * 1024 * 1024
/* What an entry weighs beside its bytes. */
const ENTRY_BYTES = 200
const KEEP_MS = 60_000
/* How long a sign-out or a ban is not noticed here. */
const VERDICT_MS = 5_000
const CREDENTIALS = ['cookie', 'authorization', 'x-api-key']

export interface Copy {
  bytes: Uint8Array
  /** Some owner of it is public: a guest sees it, and a shared cache may keep it. */
  isPublic: boolean
}

/* One read for all who ask for a copy at once, and one query for all the copies asked for in the same turn of the event loop. */
function loader(read: (hashes: string[]) => Promise<(Copy & { hash: string })[]>) {
  const reading = new Map<string, Promise<Copy | undefined>>()
  let batch: { hashes: string[]; found: Promise<Map<string, Copy>> } | undefined
  return (hash: string): Promise<Copy | undefined> => {
    let copy = reading.get(hash)
    if (copy) return copy
    if (!batch) {
      const hashes: string[] = []
      const { promise: turn, resolve } = Promise.withResolvers<void>()
      setImmediate(() => {
        batch = undefined
        resolve()
      })
      const found = turn.then(async () => new Map((await read(hashes)).map((row) => [row.hash, row])))
      batch = { hashes, found }
    }
    batch.hashes.push(hash)
    copy = batch.found.then((found) => found.get(hash)).finally(() => reading.delete(hash))
    reading.set(hash, copy)
    return copy
  }
}

export function createReads(db: AvatarDatabase): (hash: string, isSmall: boolean) => Promise<Copy | undefined> {
  const isPublic = sql<boolean>`exists (select from ${owners} where ${owners.hash} = ${images.hash} and ${owners.isPublic})`
  const loaderOf = (bytes: typeof images.small) =>
    loader((hashes) =>
      db.select({ hash: images.hash, bytes, isPublic }).from(images).where(inArray(images.hash, hashes)),
    )
  const small = loaderOf(images.small)
  const large = loaderOf(images.large)

  /* The oldest first: a hit is put anew. */
  const kept = new Map<string, { copy: Copy; until: number }>()
  let held = 0
  function release(hash: string): void {
    const entry = kept.get(hash)
    if (!entry) return
    held -= entry.copy.bytes.length + ENTRY_BYTES
    kept.delete(hash)
  }

  async function readSmall(hash: string): Promise<Copy | undefined> {
    const entry = kept.get(hash)
    if (entry && entry.until > Date.now()) {
      kept.delete(hash)
      kept.set(hash, entry)
      return entry.copy
    }
    const copy = await small(hash)
    release(hash)
    if (!copy) return undefined
    kept.set(hash, { copy, until: Date.now() + KEEP_MS })
    held += copy.bytes.length + ENTRY_BYTES
    for (const oldest of kept.keys()) {
      if (held <= CACHE_BYTES) break
      release(oldest)
    }
    return copy
  }

  return (hash, isSmall) => (isSmall ? readSmall(hash) : large(hash))
}

const verdicts = new Map<string, Promise<SessionState>>()

/** The sign-in of who asks for a picture, refused as by `defineAuthenticatedEventHandler`. A verdict is kept for a few seconds by what was
 *  presented; a failed read is not kept. */
export async function signedIn(event: H3Event): Promise<void> {
  const key = CREDENTIALS.map((name) => event.req.headers.get(name) ?? '').join('\n')
  const known = verdicts.get(key)
  if (known) {
    assignSession(event, await known)
  } else if (key.trim() !== '') {
    const state = requestSession(event)
    verdicts.set(key, state)
    const drop = (): void => void verdicts.delete(key)
    void state.then(({ status }) => (status === 'unavailable' ? drop() : void setTimeout(drop, VERDICT_MS)), drop)
  }
  await authenticate(event)
}
