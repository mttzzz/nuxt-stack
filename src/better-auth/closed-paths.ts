/* Ручки Better Auth для `disabledPaths` — проекту без `portal()`; серверные вызовы `auth.api.*` запрет не задевает.
   Сессии: отдают браузеру токены других устройств и людей, отзывают по такому токену или гасят все устройства, в том числе из входа «как». Их
   заменяет `createSessions` из `/sessions`.
   `/update-user`: пишет `name` и `image` мимо проверок проекта, а проект, меняя картинку, удаляет файл по прежнему `image`.
   `/admin/*`: меняют людей мимо правил проекта (кто кого блокирует, кому какую роль) и отдают их строки целиком. Открыты вход «как» и выход
   из него. */

export const CLOSED_AUTH_PATHS: string[] = [
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/update-user',
  '/admin/ban-user',
  '/admin/create-user',
  '/admin/get-user',
  '/admin/has-permission',
  '/admin/list-user-sessions',
  '/admin/list-users',
  '/admin/remove-user',
  '/admin/revoke-user-session',
  '/admin/revoke-user-sessions',
  '/admin/set-role',
  '/admin/set-user-password',
  '/admin/unban-user',
  '/admin/update-user',
]

/* Отдельно: вкладки прежней сборки ещё зовут эту ручку, а клиент Better Auth отказ не бросает, и старый код на 404 покажет успех.
   Закрывать выпуском позже того, в котором страница перешла на `revokeOthers`. */
export const REVOKE_OTHER_SESSIONS_PATH = '/revoke-other-sessions'
