/* The built fixture of the avatars tab behind a server that answers `/api/avatars` itself: what the tab sends arrives over real HTTP. */
import { join } from 'node:path'

import { AVATAR_ROUTE, type AvatarSaved, avatarAddress } from '../../src/avatars/types.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'

export interface Upload {
  method: string
  path: string
  type: string | null
  body: Buffer
}

export interface Api {
  /** Every write of the tab, in order. */
  uploads: Upload[]
  /** The paths of the pictures the tab asked for. */
  asked: string[]
  /** What a read of a path answers; without it 404. */
  pictures: Map<string, Uint8Array<ArrayBuffer>>
  /** What a read of any path without a picture of its own answers; without it 404. */
  anyPicture: Uint8Array<ArrayBuffer> | undefined
  /** Instead of saving: a refusal, or a promise that delays the answer. */
  answer: ((upload: Upload) => Response | Promise<Response | void> | void) | undefined
  /** A read waits for this. */
  hold: Promise<void> | undefined
}

export interface TabStand {
  origin: string
  api: Api
  /** Forgets what was sent and asked. */
  reset: () => void
  stop: () => Promise<void>
}

const fresh = (): Api => ({
  uploads: [],
  asked: [],
  pictures: new Map(),
  anyPicture: undefined,
  answer: undefined,
  hold: undefined,
})

/* The content of a picture tells its type; the tab does not care what the server calls it. */
const pictureType = (bytes: Uint8Array): string =>
  bytes[0] === 0xff ? 'image/jpeg' : bytes[0] === 0x52 ? 'image/webp' : 'image/png'

export async function startTabStand(): Promise<TabStand> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/tab'),
    project: ['@iconify-json', '@nuxt', 'tailwindcss'],
  })
  await buildFixture(dir, {})
  const server = spawnServer(dir, {})
  const app = await listeningUrl(server)
  const api = fresh()

  /* A saved picture is served at the address the answer names, so the tab shows what it has just sent. */
  async function write(upload: Upload): Promise<Response> {
    api.uploads.push(upload)
    const own = await api.answer?.(upload)
    if (own) return own
    let saved: AvatarSaved = { image: null }
    if (upload.method === 'PUT') {
      const image = avatarAddress(new Bun.CryptoHasher('sha256').update(upload.body).digest('hex'))
      api.pictures.set(image, new Uint8Array(upload.body))
      saved = { image }
    }
    return Response.json(saved)
  }

  const stand = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 120,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname.startsWith(`${AVATAR_ROUTE}/`) || pathname === '/pictures/elsewhere.png') {
        const { method } = request
        if (method === 'PUT' || method === 'DELETE') {
          const body = Buffer.from(await request.arrayBuffer())
          return write({ method, path: pathname, type: request.headers.get('content-type'), body })
        }
        api.asked.push(pathname)
        await api.hold
        const bytes = api.pictures.get(pathname) ?? api.anyPicture
        return bytes
          ? new Response(bytes, { headers: { 'content-type': pictureType(bytes) } })
          : new Response('not found', { status: 404 })
      }
      const reply = await fetch(`${app}${pathname}${search}`, { method: request.method, headers: request.headers })
      const headers = new Headers(reply.headers)
      /* `fetch` has unpacked the body already. */
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(reply.body, { status: reply.status, headers })
    },
  })

  return {
    origin: `http://127.0.0.1:${stand.port}`,
    api,
    reset: () => void Object.assign(api, fresh()),
    async stop() {
      await stand.stop(true)
      server.kill()
      await server.exited
      await removeFixture(dir)
    },
  }
}
