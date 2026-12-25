# Люди: кто кого может менять

Роль, блокировка, удаление, вход «как»: одно правило на сервер и кнопки и тесты, которые проверяют его на живом сервере портала.

## Правило — `/people`

```ts
// shared/utils/people-policy.ts
import { byRank, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'

export const peoplePolicy = definePeoplePolicy({
  outranks: byRank(['user', 'admin', 'super-admin']), // младшая роль первой
  owner: OWNER_EMAIL, // закреплён в настройках: меняет его только он сам, а почту — никто
})
```

`can(me, person, action)` отвечает, можно ли. `assert` — то же для ручки: нельзя — 403 со словами. `me` — `event.context` на сервере и `data` из
`useSession()` во вкладке, вместе с сессией.

Управляет ли человек людьми вообще, решает право ручки. Правило решает, можно ли именно этого: старшего и закреплённого владельца — нельзя ничем.
Сверх этого:

| Действие        | Ещё нельзя                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `rename`        | —                                                                                                     |
| `email`         | присвоить адрес владельца и сменить его ему самому. Отдельно от имени: код входа уйдёт на новый адрес |
| `ban`, `remove` | себя                                                                                                  |
| `unban`         | —                                                                                                     |
| `role`          | себе; другому — выше своей                                                                            |
| `impersonate`   | под собой, под заблокированным и из другого входа «как»: он потерял бы, кто вошёл                     |
| `create`        | с ролью выше своей                                                                                    |

- Равного менять можно. Нужно строже — своя `outranks: (me, other) => boolean`; своё имя и почту человек меняет и с ней.
- Прочитайте из базы всё, на что правило смотрит: `email`, если задан `owner`, и `role` для `byRank`. Поля в записи нет — ошибка со словами: пустая
  роль сделала бы старшего младшим.
- «Себя» из входа «как» — и тот, под кем вошли, и тот, кто вошёл на самом деле (`session.impersonatedBy`).
- Адрес владельца сравнивается без регистра и пробелов, пустая настройка не совпадает ни с кем. Вошедший «как владелец» — не владелец.
- Адрес задан окружением, и во вкладке его нет — держите правило в `server/`: кнопке хватает ответа, который пришёл с записью.
- У роли и почты четвёртый аргумент — какими они станут: `{ role: 'admin' }`, `{ email }`. `assert` без него не соберётся, а `can` ответит, можно ли
  менять вообще: показывать ли поле.
- Без роли — самый младший. С ролью, которой в списке нет, человек не меняет никого, и его не меняет никто: новую роль допишите в список.

### Права из базы

Когда у ролей нет старшинства, а права раздают по одному, человека меняет тот, у кого есть все его права, и выдать можно только то, что есть у
самого:

```ts
import { byPermissions, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'

export const peoplePolicy = definePeoplePolicy({
  outranks: byPermissions((person: { permissions: readonly string[] }) => person.permissions),
})

peoplePolicy.assert(event.context, person, 'role', { permissions: after }) // все права, какими они станут: роли и личные
```

### Ручка и кнопка

Ответ «можно ли» приходит вместе с записью, и кнопка правила не повторяет:

```ts
// server/api/people/[id].get.ts
export default defineProtectedEventHandler(viewUsers, async (event) => {
  const person = await findPerson(getRouterParam(event, 'id'))
  const canManage = allows(editUsers, event.context.user)
  return {
    ...person,
    canEdit: canManage && peoplePolicy.can(event.context, person, 'rename'),
    canBan: canManage && peoplePolicy.can(event.context, person, 'ban'),
  }
})

// server/api/people/[id].patch.ts
export default defineProtectedEventHandler(editUsers, async (event) => {
  const person = await findPerson(getRouterParam(event, 'id'))
  const { name, email, role } = await readValidatedBody(event, personPatch)
  if (name !== undefined) peoplePolicy.assert(event.context, person, 'rename')
  if (email !== undefined) peoplePolicy.assert(event.context, person, 'email', { email })
  if (role !== undefined) peoplePolicy.assert(event.context, person, 'role', { role })
  await updatePerson(person.id, { name, email, role })
  if (role !== undefined) await sessions.endImpersonated(person.id)
})
```

```vue
<UButton v-if="person.canEdit">Изменить</UButton>
```

- После блокировки и удаления — `sessions.endUser(id)`, после каждой записи роли — `sessions.endImpersonated(id)` ([docs/sessions.md](sessions.md)):
  входы, открытые под чужим именем, записаны на чужого человека, и сами они не кончатся.
- Роли, которые предложить в списке: `ROLES.filter((role) => peoplePolicy.can(me, person, 'role', { role }))`.

### Вход «как»

Ручка Better Auth правила не знает: плагин `admin` отличает только администраторов от остальных.

```ts
betterAuth({
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/admin/impersonate-user') return
      const [me, person] = [await getSessionFromCtx(ctx), await findPerson(String(ctx.body?.userId))]
      if (me && person && !peoplePolicy.can(me, person, 'impersonate')) {
        throw ctx.error('FORBIDDEN', { message: 'Войти под этим человеком нельзя' })
      }
    }),
  },
})
```

- `String` обязателен: Better Auth приводит `userId` к строке сам, и `["…"]` в теле — тот же человек. Проверка `typeof userId === 'string'` такой
  запрос пропустила бы.
- `assert` тут не годится: ошибку не своего класса Better Auth отдаёт пустым 500.
- `getSessionFromCtx` читает строку таблицы, полей `customSession` в ней нет: права из базы добавьте сами.

## Тесты — `/test/people`

Правила общие, а роли, люди и запросы — ваши. Чего у портала нет, того не передавайте: правило не поставится.

```ts
// test/integration/people.test.ts
import { peopleRules, type Person } from '@mttzzz/nuxt-stack/test/people'

const call = (me: Person, method: string, path: string, body: object = {}) =>
  fetch(`${stack.host}${path}`, {
    method,
    headers: { cookie: me.cookie, origin: stack.host, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const newEmail = () => `${crypto.randomUUID()}@example.com`

peopleRules({
  ranks: ['user', 'admin', 'super-admin'], // младшая первой
  managers: ['admin', 'super-admin'], // кто управляет людьми
  person: (role) => createSignedInPerson(role), // новый, со своей сессией: { id, cookie }
  protectedPerson: () => signInOwner(), // тот, чей адрес в `owner`
  read: (id) =>
    db.query.users.findFirst({ where: { id }, columns: { name: true, email: true, role: true, banned: true } }),
  sessions: (id) => db.$count(sessions, or(eq(sessions.userId, id), eq(sessions.impersonatedBy, id))),
  act: {
    rename: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { name: `Имя ${crypto.randomUUID()}` }),
    changeEmail: (me, id) => call(me, 'PATCH', `/api/people/${id}`, { email: newEmail() }),
    ban: (me, id) => call(me, 'POST', `/api/people/${id}/ban`),
    unban: (me, id) => call(me, 'POST', `/api/people/${id}/unban`),
    remove: (me, id) => call(me, 'DELETE', `/api/people/${id}`),
  },
  setRole: (me, id, role) => call(me, 'PATCH', `/api/people/${id}`, { role }),
  create: (me, role) => call(me, 'POST', '/api/people', { name: 'Новый Человек', email: newEmail(), role }),
  impersonate: (me, userId) => call(me, 'POST', '/api/auth/admin/impersonate-user', { userId }),
})
```

Что проверено:

- старший из `managers` с младшим может всё: сервер, который отказывает всем, остальные правила прошёл бы;
- гость и тот, кто людьми не управляет, не могут ничего, и себя не повысить;
- старшего не переименовать, не заблокировать, не разблокировать, не удалить, не понизить, и почту ему не сменить; до старшего никого не поднять,
  такого не завести и под ним не войти;
- себя не заблокировать, не удалить и не понизить, и из входа «как» под равным тоже;
- роли, которой нет, не назначить;
- закреплённого владельца не трогает и равный ему;
- под заблокированным не войти, а из входа «как» — и ни под кем другим;
- блокировка, удаление и понижение кончают входы, которые человек открыл под чужим именем.

Отказ — это 4xx и прежняя строка в базе. Права из базы: `ranks` — любые роли, где у каждой следующей есть все права предыдущей. Людей правила
заводят и не убирают, поэтому гоняйте их на базе стенда. Только для `bun test`.
