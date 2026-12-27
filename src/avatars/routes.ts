/* THE ENDPOINTS of `/api/avatars/**`; the module registers one route per handler. A picture is shown to the signed-in, a public one to
   anyone; in an «enter as» visit nothing is changed: a picture is the person's own word. */

import { defineHandler, type EventHandler, getRouterParam } from 'nitro/h3'

import { defineAuthenticatedEventHandler, type ProtectedEvent } from '../access/server/index.ts'
import { badRequestAppError, createAppError, forbiddenAppError, notFoundAppError } from '../errors/server.ts'
import { OWN_VISIT } from '../people/visit.ts'
import { NOT_A_PICTURE, unsupported } from './images.ts'
import { createReads, signedIn } from './reads.ts'
import type { RouteName } from './route-table.ts'
import { type AvatarDatabase, type AvatarsOptions, quiet, type Store } from './store.ts'
import { SMALL, UPLOAD_MAX_BYTES } from './types.ts'

const FILE = new RegExp(`^(?<hash>[\\da-f]{64})(?<small>-${String(SMALL)})?\\.webp$`, 'u')
const TYPES: ReadonlySet<string> = new Set(['image/webp', 'image/jpeg', 'image/png'])
/* The address is made of the content, so it never has to be asked again. */
const FOREVER = 'max-age=31536000, immutable'

const tooLarge = () =>
  createAppError({
    statusCode: 413,
    code: 'BODY_TOO_LARGE',
    message: `Слишком большой файл: не больше ${String(UPLOAD_MAX_BYTES / 1024 / 1024)} МБ`,
  })

/* Read here and no further than the limit: the server's own limit is far larger. */
async function bodyOf({ req }: ProtectedEvent): Promise<Uint8Array> {
  if (!TYPES.has(req.headers.get('content-type') ?? '')) throw unsupported(NOT_A_PICTURE)
  if (Number(req.headers.get('content-length')) > UPLOAD_MAX_BYTES) throw tooLarge()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of req.body ?? []) {
      size += part.byteLength
      if (size > UPLOAD_MAX_BYTES) throw tooLarge()
      parts.push(part)
    }
  } catch (error) {
    throw req.signal.aborted ? badRequestAppError('Загрузка прервана') : error
  }
  return Buffer.concat(parts, size)
}

/* A change of one's own or somebody else's picture: in an «enter as» visit neither is the visitor's to make. */
const write = <Result>(handler: (event: ProtectedEvent) => Promise<Result>) =>
  defineAuthenticatedEventHandler((event) =>
    quiet(async () => {
      if (typeof event.context.session.impersonatedBy === 'string') throw forbiddenAppError(OWN_VISIT)
      return handler(event)
    }),
  )

export function createRoutes<Db extends AvatarDatabase>(
  { db, mayEdit }: AvatarsOptions<Db>,
  { choose }: Store<Db>,
): Record<RouteName, EventHandler> {
  const read = createReads(db)

  async function somebody(event: ProtectedEvent): Promise<string> {
    const owner = decodeURIComponent(getRouterParam(event, 'owner')!)
    if ((await mayEdit?.(event.context.user, owner)) !== true) throw forbiddenAppError('Менять это фото вам нельзя')
    return owner
  }

  return {
    file: defineHandler((event) => {
      /* A refusal of any kind is asked anew. */
      event.res.errHeaders.set('cache-control', 'no-store')
      return quiet(async () => {
        const name = FILE.exec(getRouterParam(event, 'file')!)?.groups
        const copy = name && (await read(name.hash!, name.small !== undefined))
        /* The sign-in comes before «not found»: a guest learns nothing about which pictures there are. A public one is served without a
           session read, so no cookie goes into a shared cache. */
        if (!copy?.isPublic) await signedIn(event)
        if (!copy) throw notFoundAppError('Фото не найдено')
        event.res.headers.set('content-type', 'image/webp')
        event.res.headers.set('content-length', String(copy.bytes.length))
        event.res.headers.set('cache-control', `${copy.isPublic ? 'public' : 'private'}, ${FOREVER}`)
        event.res.headers.set('x-content-type-options', 'nosniff')
        return copy.bytes
      })
    }),
    upload: write(async (event) => choose(event.context.user.id, await bodyOf(event))),
    remove: write((event) => choose(event.context.user.id, null)),
    uploadOf: write(async (event) => {
      const owner = await somebody(event)
      return choose(owner, await bodyOf(event))
    }),
    removeOf: write(async (event) => choose(await somebody(event), null)),
  }
}
