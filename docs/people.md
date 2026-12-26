# People: who can change whom

Role, ban, removal, sign-in "as" another person: one rule for the server and the buttons, and tests that check it on the portal's live server.

## The rule — `/people`

```ts
// server/utils/people-policy.ts
import { byRank, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'

export const peoplePolicy = definePeoplePolicy({
  outranks: byRank(['user', 'admin', 'super-admin']), // lowest role first
  owner: OWNER_EMAIL, // pinned in the settings: only the owner changes the owner, and nobody changes the email
})
```

| Call                          | Answer                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `can(me, person, action)`     | whether it is allowed — for a button                                          |
| `refusal(me, person, action)` | why it is not allowed, in words for the screen; `undefined` — allowed         |
| `assert(me, person, action)`  | nothing, and if not allowed, 403 with the same words: this is for an endpoint |
| `isOwner(person)`             | whether this is the pinned owner                                              |

`me` is `event.context` in an endpoint, `ctx` in `defineListHandler`, `data` from `useSession()` in the tab. Its session must always name `impersonatedBy`, even if empty: without it, someone who signed in "as" another person would ban themselves. In the tab, the session type is what `customSession` returned: return this field too.

Whether a person manages people at all is decided by the endpoint's permission. The rule decides whether this particular person may be acted on: a higher-ranked one and the pinned owner may not, by any action.
In addition:

| Action          | Also not allowed                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rename`        | —                                                                                                                                                  |
| `email`         | to assign the owner's address, and to change the owner's address by the owner. Separate from the name: the sign-in code will go to the new address |
| `ban`, `remove` | yourself                                                                                                                                           |
| `unban`         | —                                                                                                                                                  |
| `role`          | to yourself; to another person, one with permissions you do not have                                                                               |
| `impersonate`   | yourself, a banned person, and from within another sign-in "as" someone: it would lose who signed in                                               |
| `create`        | with permissions you do not have, and with the owner's address                                                                                     |

- **`rename` covers the name and everything that has no action of its own:** phone, job title, photo.
- An equal may be changed. If you need it stricter, use your own `outranks: (me, other) => boolean`; a person changes their own name and email even with it. If only the sign-in "as" another person needs to be stricter, that is `mayImpersonate`: `(me, other) => !ladder(other, me)`, where `ladder` is your `byRank(…)`, will not let anyone in as an equal.
- For role and email, the fourth argument is what they will become: `{ role: 'admin' }`, `{ email }`. `assert` will not compile without it, while `can` answers whether changing is allowed at all: whether to show the field. **The previous role and email are not an edit:** a form that sends the whole card saves even on your own card.
- Read from the database everything the rule looks at: `role` for `byRank`, and `email` if the settings have `owner`, even an empty one. A field missing from the record is an error with words: an empty role would make a higher-ranked person lower-ranked. The same for a person being created: `{ role, email }`; if there is no address yet, `email: ''`.
- **From inside an «enter as» visit both cards are view-only:** the visited person's and the visitor's own (`session.impersonatedBy`). Every
  action on them is refused with the words of `assertOwnVisit` ([docs/sessions.md](sessions.md)).
- **The portal must create the owner itself, with the right role from the start:** by the migrator or when reading the session. Nobody can be created with the owner's address through an endpoint, and afterwards nobody will change the owner's role.
- The owner's address is compared ignoring case and spaces; an empty setting matches nobody. Someone signed in "as the owner" is not the owner.
- If the address is set by the environment and the tab does not have it, keep the rule in `server/`: a button only needs the answer that came with the record.
- Without a role, a person is the lowest-ranked. With a role that is not in the list, a person changes nobody and nobody changes them: add a new role to the list.

### Permissions from the database

When roles have no seniority and permissions are granted one by one, a person can be changed by someone who has all of that person's permissions, and you can grant only what you have yourself:

```ts
import { byPermissions, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'

export const peoplePolicy = definePeoplePolicy({
  outranks: byPermissions((person: { permissions: readonly string[] }) => person.permissions),
})

peoplePolicy.assert(event.context, person, 'role', { permissions: after }) // all permissions as they will become: role and personal ones
```

An administrator is often outside the matrix: the administrator lacks something that a salesperson was given, and such a rule would not let them change that salesperson. And someone who had all permissions switched on could change the administrator. In that case, put the role on top as your own condition:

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

### Endpoint and button

Send the answer to "is it allowed" with the record; the button must not repeat the rule:

```ts
// server/api/people/index.get.ts — in the list's `fetch`, the one asking is `ctx` itself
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
  /* Unconditional: a higher-ranked person's phone and job title are closed to others too, and they have no action of their own. */
  peoplePolicy.assert(event.context, person, 'rename')
  /* Each with its own `if`: with `else`, any role would get through together with a name. */
  if (email !== undefined) peoplePolicy.assert(event.context, person, 'email', { email })
  if (role !== undefined) peoplePolicy.assert(event.context, person, 'role', { role })
  await updatePerson(person.id, patch)
  if (role !== undefined) await sessions.endImpersonated(person.id)
})
```

```vue
<UButton v-if="person.canEdit">Изменить</UButton>
```

- All checks first, then the write: a refusal after it will no longer undo anything.
- After a ban or removal, `sessions.endUser(id)`; after every write of a role, `sessions.endImpersonated(id)` ([docs/sessions.md](sessions.md)): sign-ins opened under another name are recorded on the other person, and they will not end by themselves.
- Roles to offer in the list: `ROLES.filter((role) => peoplePolicy.can(me, person, 'role', { role }))`.

### Signing in as another person

The Better Auth endpoint does not know the rule: the `admin` plugin looks only at the roles from its own settings ([docs/sign-in.md](sign-in.md#what-responds-to-the-outside--portal)).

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

- `String` is mandatory: Better Auth converts `userId` to a string itself, and `["…"]` in the body is the same person. A check `typeof userId === 'string'` would let such a request through.
- **If there is no session or no person, the hook must refuse, not `return`.** `getSessionFromCtx` answers `null` on a database failure too, and after the hook the plugin would read both itself and let the request through past the rule. `refusal` and `can` answer "not allowed" without a session.
- `assert` does not fit here: Better Auth returns an error of a class other than its own as an empty 500.
- `getSessionFromCtx` reads table rows: its type does not know the plugin's fields, which is why they are named, and it has no `customSession` fields at all — add the permissions from the database yourself.

## Tests — `/test/people`

The rules are shared, while the roles, people and requests are yours. Do not pass what the portal does not have: the rule will not be set up.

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
  ranks: ['user', 'admin', 'super-admin'], // lowest first
  managers: ['admin', 'super-admin'], // who manages people
  person: (role) => createSignedInPerson(role), // a new one, with their own session: { id, cookie }
  protectedPerson: () => signInOwner(), // the one whose address is in `owner`; called once
  read: (where) =>
    db.query.users.findFirst({ where, columns: { name: true, email: true, role: true, banned: true, phone: true } }),
  sessions: (id) => db.$count(sessions, or(eq(sessions.userId, id), eq(sessions.impersonatedBy, id))),
  act: {
    rename: (me, id) => patch(me, id, { name: newName() }),
    edit: (me, id) => patch(me, id, { phone: crypto.randomUUID() }), // a field that has no action of its own
    changeEmail: (me, id) => patch(me, id, { email: `${crypto.randomUUID()}@example.com` }),
    ban: (me, id) => call(me, 'POST', `/api/people/${id}/ban`),
    unban: (me, id) => call(me, 'POST', `/api/people/${id}/unban`),
    remove: (me, id) => call(me, 'DELETE', `/api/people/${id}`),
  },
  setRole: (me, id, role) => patch(me, id, { role }),
  saveCard: (me, id, role) => patch(me, id, { name: newName(), role }), // form: name and role in one request
  create: (me, role, email) => call(me, 'POST', '/api/people', { name: 'Новый Человек', email, role }),
  impersonate: (me, body) => call(me, 'POST', '/api/auth/admin/impersonate-user', body),
})
```

- `read` searches both by id and by address: the rules use the address to check that a person whose creation was refused was not recorded. It must return the field that `edit` changes.
- **`impersonate` receives the request body, not an id:** `userId` in it can also be a list of one id — this is how the rule gets bypassed. If you sign in through your own endpoint with the id in the address — `(me, { userId }) => call(me, 'POST', `/api/people/${String(userId)}/enter`)`.
- The tests can be run in parallel (`--concurrent`). The rules create new people every time and do not remove them, so the database belongs on a test stand. And there is only one owner in the database: keep a test that edits the owner's card in this same file.

What is checked:

- the highest of `managers` can do everything to a lower-ranked person: a server that refuses everyone would pass the other rules;
- a guest and someone who does not manage people can do nothing, and cannot promote themselves;
- a higher-ranked person cannot be renamed, banned, unbanned, removed or demoted, and neither a field nor the email can be changed for them; nobody can be raised to the higher rank, not even together with a new name; such a person cannot be created, and nobody can sign in as them;
- nobody bans, removes or demotes themselves, and nobody enters as themselves;
- from inside a visit neither card changes: the visited person's and the visitor's own;
- your own card can be saved with the role unchanged;
- a role that does not exist cannot be assigned;
- even an equal must not be able to change the pinned owner, and even the owner must not be able to change their own email;
- nobody can sign in as a banned person, and from within a "sign in as" session (impersonation), not as anyone else either;
- a ban, removal and demotion end the sign-ins that the person opened as someone else.

A refusal is a 4xx and an unchanged database: the person has not changed, a new one is not recorded, no sign-in is opened. Permissions from the database: `ranks` is any roles where each next one has all the permissions of the previous one. Only for `bun test`.
