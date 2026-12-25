/** Build routes: the file in `.output` by which `guestAccess` walks the API. */
export const SERVER_ROUTES_FILE = 'server-routes.json'

export interface ServerRoute {
  /** Nitro route pattern: `/api/users/:id`; `[...].ts` is `/api/**`, and `[...key].ts` is `/api/files/:key(.*)`. */
  route: string
  /** Method in capital letters; `undefined`: the endpoint answers any method. */
  method?: string | undefined
}
