/* Ручки Better Auth для `disabledPaths`; серверные вызовы `auth.api.*` запрет не задевает.
   Сессии: отдают браузеру токены других устройств и людей или отзывают по такому токену. Их заменяет `createSessions` из `/sessions`.
   `/update-user`: пишет `name` и `image` мимо проверок проекта, а проект, меняя картинку, удаляет файл по прежнему `image`. */

export const CLOSED_AUTH_PATHS: string[] = [
  '/list-sessions',
  '/revoke-session',
  '/admin/list-user-sessions',
  '/admin/revoke-user-session',
  '/update-user',
]

/* Отдельно: вкладки прежней сборки ещё зовут эту ручку, а клиент Better Auth отказ не бросает, и старый код на 404 покажет успех.
   Закрывать выпуском позже того, в котором страница перешла на `revokeOthers`. */
export const REVOKE_OTHER_SESSIONS_PATH = '/revoke-other-sessions'
