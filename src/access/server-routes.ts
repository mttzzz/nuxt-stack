/** Маршруты сборки — файл в `.output`, по которому `guestAccess` обходит API. */
export const SERVER_ROUTES_FILE = 'server-routes.json'

export interface ServerRoute {
  /** Шаблон маршрута Nitro: `/api/users/:id`; `[...].ts` — это `/api/**`, а `[...key].ts` — `/api/files/:key(.*)`. */
  route: string
  /** Метод заглавными буквами; `undefined` — ручка отвечает на любой. */
  method?: string | undefined
}
