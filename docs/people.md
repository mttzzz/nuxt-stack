# Люди: кто кого может менять

Роль, блокировка, удаление, вход «как»: одно правило на сервер и кнопки и тесты, которые проверяют его на живом сервере портала.

## Правило — `/people`

```ts
// server/utils/people-policy.ts
import { byRank, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'

export const peoplePolicy = definePeoplePolicy({
  outranks: byRank(['user', 'admin', 'super-admin']), // младшая роль первой
  owner: OWNER_EMAIL, // закреплён в настройках: меняет его только он сам, а почту — никто
})
```

| Вызов                         | Ответ                                                   |
| ----------------------------- | ------------------------------------------------------- |
| `can(me, person, action)`     | можно ли — кнопке                                       |
| `refusal(me, person, action)` | почему нельзя, словами для экрана; `undefined` — можно  |
| `assert(me, person, action)`  | ничего, а нельзя — 403 с теми же словами: это для ручки |
| `isOwner(person)`             | закреплённый ли это владелец                            |

`me` — `event.context` в ручке, `ctx` в `defineListHandler`, `data` из `useSession()` во вкладке. В его сессии `impersonatedBy` назван всегда, хоть и
пустым: без него вошедший «как» другой заблокировал бы самого себя. Во вкладке тип сессии — то, что вернул `customSession`: верните и это поле.

Управляет ли человек людьми вообще, решает право ручки. Правило решает, можно ли именно этого: старшего и закреплённого владельца — нельзя ничем.
Сверх этого:

| Действие        | Ещё нельзя                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `rename`        | —                                                                                                     |
| `email`         | присвоить адрес владельца и сменить его ему самому. Отдельно от имени: код входа уйдёт на новый адрес |
| `ban`, `remove` | себя                                                                                                  |
| `unban`         | —                                                                                                     |
| `role`          | себе; другому — с правами, которых нет у вас                                                          |
| `impersonate`   | под собой, под заблокированным и из другого входа «как»: он потерял бы, кто вошёл                     |
| `create`        | с правами, которых нет у вас, и на адрес владельца                                                    |

- **`rename` — это имя и всё, у чего своего действия нет:** телефон, должность, фото.
- Равного менять можно. Нужно строже — своя `outranks: (me, other) => boolean`; своё имя и почту человек меняет и с ней. Строже нужен только вход
  «как» — `mayImpersonate`: `(me, other) => !ladder(other, me)`, где `ladder` — ваш `byRank(…)`, не пустит под равного.
- У роли и почты четвёртый аргумент — какими они станут: `{ role: 'admin' }`, `{ email }`. `assert` без него не соберётся, а `can` ответит, можно ли
  менять вообще: показывать ли поле. **Прежние роль и почта — не правка:** форма, которая шлёт карточку целиком, сохраняется и у себя самого.
- Прочитайте из базы всё, на что правило смотрит: `role` для `byRank` и `email`, если в настройках есть `owner`, пусть и пустой. Поля в записи нет —
  ошибка со словами: пустая роль сделала бы старшего младшим. То же у того, кого заводят: `{ role, email }`; адреса ещё нет — `email: ''`.
- **From inside an «enter as» visit both cards are view-only:** the visited person's and the visitor's own (`session.impersonatedBy`). Every
  action on them is refused with the words of `assertOwnVisit` ([docs/sessions.md](sessions.md)).
- **Владельца заводит сам портал, сразу с нужной ролью:** мигратором или при чтении сессии. Через ручку на его адрес никого не завести, а роль ему
  потом не сменит никто.
- Адрес владельца сравнивается без регистра и пробелов, пустая настройка не совпадает ни с кем. Вошедший «как владелец» — не владелец.
- Адрес задан окружением, и во вкладке его нет — держите правило в `server/`: кнопке хватает ответа, который пришёл с записью.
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

Администратор часто вне матрицы: чего-то, что выдали продавцу, у него самого нет, и такое правило не дало бы ему этого продавца менять. А тот, кому
включили все права, менял бы администратора. Тогда роль — своим условием поверх:

```ts
interface Rank {
  role: string
  permissions: readonly string[]
}

const holdsAll = byPermissions(({ permissions }: Rank) => permissions)

export const peoplePolicy = definePeoplePolicy({
  outranks: (me: Rank, other: Rank) => me.role === 'admin' || (other.role !== 'admin' && holdsAll(me, other)),
})
```

### Ручка и кнопка

Ответ «можно ли» приходит вместе с записью, и кнопка правила не повторяет:

```ts
// server/api/people/index.get.ts — в `fetch` списка тот, кто спрашивает, — сам `ctx`
rows.map((row) => ({ ...row, canBan: allows(editUsers, ctx.user) && peoplePolicy.can(ctx, row, 'ban') }))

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
  const patch = await readValidatedBody(event, personPatch)
  const { email, role } = patch
  /* Без условия: телефон и должность старшего чужим рукам тоже закрыты, а своего действия у них нет. */
  peoplePolicy.assert(event.context, person, 'rename')
  /* Каждое — своим `if`: с `else` вместе с именем прошла бы любая роль. */
  if (email !== undefined) peoplePolicy.assert(event.context, person, 'email', { email })
  if (role !== undefined) peoplePolicy.assert(event.context, person, 'role', { role })
  await updatePerson(person.id, patch)
  if (role !== undefined) await sessions.endImpersonated(person.id)
})
```

```vue
<UButton v-if="person.canEdit">Изменить</UButton>
```

- Сначала все проверки, потом запись: отказ после неё уже ничего не отменит.
- После блокировки и удаления — `sessions.endUser(id)`, после каждой записи роли — `sessions.endImpersonated(id)` ([docs/sessions.md](sessions.md)):
  входы, открытые под чужим именем, записаны на чужого человека, и сами они не кончатся.
- Роли, которые предложить в списке: `ROLES.filter((role) => peoplePolicy.can(me, person, 'role', { role }))`.

### Вход «как»

Ручка Better Auth правила не знает: плагин `admin` смотрит только на роли из своих настроек ([docs/sign-in.md](sign-in.md#что-отвечает-снаружи--portal)).

```ts
betterAuth({
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/admin/impersonate-user') return
      const [me, person] = await Promise.all([
        getSessionFromCtx<{ role: string }, { impersonatedBy: string | null }>(ctx),
        db.query.users.findFirst({ where: { id: String(ctx.body?.userId) } }),
      ])
      const words = person ? peoplePolicy.refusal(me, person, 'impersonate') : 'Человек не найден'
      if (words) throw ctx.error('FORBIDDEN', { message: words })
    }),
  },
})
```

- `String` обязателен: Better Auth приводит `userId` к строке сам, и `["…"]` в теле — тот же человек. Проверка `typeof userId === 'string'` такой
  запрос пропустила бы.
- **Нет сессии или человека — отказ, а не `return`.** `getSessionFromCtx` отвечает `null` и на сбой базы, а плагин после хука прочитал бы обоих
  сам и пустил мимо правила. `refusal` и `can` без сессии отвечают «нельзя».
- `assert` тут не годится: ошибку не своего класса Better Auth отдаёт пустым 500.
- `getSessionFromCtx` читает строки таблиц: полей плагина не знает её тип, поэтому они названы, а полей `customSession` в ней нет вовсе — права из
  базы добавьте сами.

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
const patch = (me: Person, id: string, body: object) => call(me, 'PATCH', `/api/people/${id}`, body)
const newName = () => `Имя ${crypto.randomUUID()}`

peopleRules({
  ranks: ['user', 'admin', 'super-admin'], // младшая первой
  managers: ['admin', 'super-admin'], // кто управляет людьми
  person: (role) => createSignedInPerson(role), // новый, со своей сессией: { id, cookie }
  protectedPerson: () => signInOwner(), // тот, чей адрес в `owner`; зовётся один раз
  read: (where) =>
    db.query.users.findFirst({ where, columns: { name: true, email: true, role: true, banned: true, phone: true } }),
  sessions: (id) => db.$count(sessions, or(eq(sessions.userId, id), eq(sessions.impersonatedBy, id))),
  act: {
    rename: (me, id) => patch(me, id, { name: newName() }),
    edit: (me, id) => patch(me, id, { phone: crypto.randomUUID() }), // поле, у которого своего действия нет
    changeEmail: (me, id) => patch(me, id, { email: `${crypto.randomUUID()}@example.com` }),
    ban: (me, id) => call(me, 'POST', `/api/people/${id}/ban`),
    unban: (me, id) => call(me, 'POST', `/api/people/${id}/unban`),
    remove: (me, id) => call(me, 'DELETE', `/api/people/${id}`),
  },
  setRole: (me, id, role) => patch(me, id, { role }),
  saveCard: (me, id, role) => patch(me, id, { name: newName(), role }), // форма: имя и роль одним запросом
  create: (me, role, email) => call(me, 'POST', '/api/people', { name: 'Новый Человек', email, role }),
  impersonate: (me, body) => call(me, 'POST', '/api/auth/admin/impersonate-user', body),
})
```

- `read` ищет и по id, и по адресу: по нему правила смотрят, не записан ли тот, кого завести отказали. Поле, которое меняет `edit`, он возвращает
  обязательно.
- **`impersonate` получает тело запроса, а не id:** `userId` в нём бывает и списком из одного id — так правило обходят. Входите своей ручкой с id в
  адресе — `(me, { userId }) => call(me, 'POST', `/api/people/${String(userId)}/enter`)`.
- Тесты можно гонять разом (`--concurrent`). Людей правила каждый раз заводят новых и не убирают, поэтому базе место на стенде. А владелец в базе один:
  тест, который правит его карточку, держите в этом же файле.

Что проверено:

- старший из `managers` с младшим может всё: сервер, который отказывает всем, остальные правила прошёл бы;
- гость и тот, кто людьми не управляет, не могут ничего, и себя не повысить;
- старшего не переименовать, не заблокировать, не разблокировать, не удалить, не понизить, ни поля, ни почты ему не сменить; до старшего никого не
  поднять, и вместе с новым именем тоже; такого не завести и под ним не войти;
- nobody bans, removes or demotes themselves, and nobody enters as themselves;
- from inside a visit neither card changes: the visited person's and the visitor's own;
- своя карточка с прежней ролью сохраняется;
- роли, которой нет, не назначить;
- закреплённого владельца не трогает и равный ему, а почту себе не меняет и он сам;
- под заблокированным не войти, а из входа «как» — и ни под кем другим;
- блокировка, удаление и понижение кончают входы, которые человек открыл под чужим именем.

Отказ — это 4xx и прежняя база: человек не изменился, новый не записан, вход не открыт. Права из базы: `ranks` — любые роли, где у каждой следующей
есть все права предыдущей. Только для `bun test`.
