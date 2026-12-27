/* PICTURES OF PEOPLE, the server: `server/avatars.ts` of a project gives what only it knows, the module registers the routes
   (`./setup.ts`). Loads in `bun test`, and touches the database only when asked: a build and a start need none. */

import type { EventHandler } from 'nitro/h3'

import type { RouteName } from './route-table.ts'
import { createRoutes } from './routes.ts'
import { type AvatarDatabase, type AvatarsOptions, createStore, type Store } from './store.ts'

export type { AvatarDatabase, AvatarsOptions, TransactionOf } from './store.ts'
export { avatarAddress, type AvatarSaved, hashOf } from './types.ts'

export interface Avatars<Db extends AvatarDatabase = AvatarDatabase> extends Omit<Store<Db>, 'choose'> {
  /** The module's: the handler of each route. */
  routes: Record<RouteName, EventHandler>
}

/**
 * `server/avatars.ts`:
 *
 *     export default defineAvatars({
 *       db,
 *       save: (tx, owner, image) => tx.update(users).set({ image }).where(eq(users.id, owner)),
 *     })
 */
export function defineAvatars<Db extends AvatarDatabase>(options: AvatarsOptions<Db>): Avatars<Db> {
  const store = createStore(options)
  const { put, remove, forget, move } = store
  return { put, remove, forget, move, routes: createRoutes(options, store) }
}
