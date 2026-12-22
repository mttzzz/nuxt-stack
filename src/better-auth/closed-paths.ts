/* Ручки Better Auth, которые отдают браузеру токены сессий других устройств и людей или отзывают по такому токену, — для `disabledPaths`.
   Их заменяет `createSessions` из `/sessions`: список без токенов и отзыв по `id`. Серверные вызовы `auth.api.*` запрет не задевает. */

export const CLOSED_AUTH_PATHS: string[] = [
  '/list-sessions',
  '/revoke-session',
  '/admin/list-user-sessions',
  '/admin/revoke-user-session',
]

/* Отдельно: вкладки прежней сборки ещё зовут эту ручку, а клиент Better Auth отказ не бросает, и старый код на 404 покажет успех.
   Закрывать выпуском позже того, в котором страница перешла на `revokeOthers`. */
export const REVOKE_OTHER_SESSIONS_PATH = '/revoke-other-sessions'
