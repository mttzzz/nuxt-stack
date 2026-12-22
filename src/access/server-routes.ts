/** Маршруты сборки — файл в `.output`, по которому `guestAccess` обходит API. */
export const SERVER_ROUTES_FILE = 'server-routes.json'

export interface ServerRoute {
  /** Шаблон маршрута Nitro: `/api/users/:id`, `/api/files/**`. */
  route: string
  /** Метод заглавными буквами; `undefined` — ручка отвечает на любой. */
  method?: string | undefined
}
