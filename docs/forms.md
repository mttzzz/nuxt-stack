# Edit forms

A form that sends the whole record puts old values back on top of new ones: a coworker changed the status while it was open; the window was reopened
before the table was re-read. `useEditForm` from `/forms` sends only what was changed and merges new data with what was typed.

```vue
<script setup lang="ts">
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

const { data: user, refetch } = useQuery(userQuery(id))

const form = useEditForm({
  record: () => user.value,
  fields: (row) => ({ name: row?.name ?? '', phone: row?.phone ?? null }),
  refresh: async () => (await refetch()).data,
})
const { mutate: save, isPending } = useMutation({
  mutationFn: () =>
    form.save((changes, updatedAt) =>
      $fetch<User>(`/api/users/${id}`, { method: 'PATCH', body: { ...changes, updatedAt } }),
    ),
})
</script>

<template>
  <UForm
    :state="form.state"
    @submit="save()"
  >
    <UInput v-model="form.state.name" />
    <UButton
      type="submit"
      :loading="isPending"
      >Сохранить</UButton
    >
  </UForm>
</template>
```

- **`record`**: the record from the query cache or the row from a fresh list by `id`, not a snapshot taken on click: a snapshot does not update. If the `id` changes,
  the form is filled anew. If the record disappears, the form stays as it is: a coworker's change took it out of the query results. A window that both creates and edits
  must decide which at opening time, not by whether a record is present: otherwise «Сохранить» would create a duplicate.
- **`id`**: the record key, if it is not `id`: `id: (row) => row.projectId`. For a single record, such as settings, use `id: () => 'settings'`.
- **`fields`**: the form fields built from the record; without a record, an empty form, and the same for a «создать» window. A date, a list and a nested object are compared by
  content. Do not put a random row key (`key: crypto.randomUUID()`) here: the list would look changed on every read.
  Read only the record in `fields`: if another source changes while the record stays the same, the form will not see it.
- **`refresh`**: re-read the record. Required if the endpoint checks `updatedAt`: see below.
- **`open: Ref<boolean>`**: for a window: each opening fills the form anew.
- **`save(send)`**: `send` receives the changes and `updatedAt`. **Return the endpoint's response from it**, the record or a part of it with `updatedAt`: without it
  the next save will go out with the previous date. What was typed while the request was in flight is preserved; a second save waits for the first, and a double click is
  one request.
- **`changes()`**: the same changes, without sending; an empty object means there is nothing to save. A field cleared to `undefined` is sent as `null`. An endpoint
  that checks `updatedAt` will also accept the whole record, `{ ...form.state, updatedAt }`: untouched fields in `state` are already fresh. This is simpler when
  the server validates fields together.
- A «создать» window must send `form.state`, not `changes`: a value filled in by default is not an edit, and the endpoint would not receive it.
- `UEditor` with a `placeholder` appends an empty paragraph already on opening if the text does not end with a paragraph but with a list, table or image. The field
  would look changed with no person involved, and the form would send it over someone else's edit. After a save from the editor the text is stable, so check
  records that arrived through import or the API: `isChanged` after opening must be `false`.
- **Linked fields as one object field:** `{ amount, currencyId }`, mutually exclusive flags. Separately, a coworker's amount would merge in silently, the
  dispute would be only about the currency, and «оставить моё» would give their number in my currency.
- A list is compared as a whole: two people each adding a row is a dispute, not a merge. A set of checkboxes where each one matters needs its own «добавить» and
  «убрать» endpoint.
- `setSelected` from `useSelectSearch` also writes to the model. Set the label from a fresh record only if the value matches the one in `form.state`:
  otherwise the person's choice will revert to the previous one.
- **`isChanged`**: whether there is anything to save. A button with `:disabled="!form.isChanged.value"` will not let the person press «Сохранить» without edits; if people are used to
  it simply closing the window, do not add this.
- A field calculated from others (a term from dates) must be a `computed`, not a `watch`: the form will take a write from a `watch` into `state` as typed input.
- A form component that copies the initial state into itself will not see new data, and its copy, poured back into `form.state` on submit,
  will revert the coworker's fields to their previous values. Give the fields `form.state` itself.

### A colleague changed the record

The server checks the record as a whole and rejects on any edit by someone else, but the person cares only about an edit in their own field. So on a 409 `STALE_RECORD`
the form calls `refresh` and decides itself:

- the coworker changed another field: the edit is sent again, the person notices nothing;
- the write went through the first time and the response was lost: this is success, it is not written a second time;
- they changed the same field: rejection. What was typed stays, and the next «Сохранить» is the person's decision. A dispute that the form sees without the server
  is reported with the same `STALE_RECORD`, without sending a request. It has its own text: the record is already fresh, there is nothing to refresh.

**Show the new value under the field** with an `EditDispute` line (requires `@nuxt/ui`). While there is no dispute, it is empty:

```vue
<script setup lang="ts">
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'
</script>

<template>
  <UFormField label="Телефон">
    <UInput v-model="form.state.phone" />
    <EditDispute
      :form="form"
      name="phone"
      text
    />
  </UFormField>
  <UFormField label="Менеджер">
    <USelect
      v-model="form.state.managerId"
      :items="managers"
    />
    <EditDispute
      :form="form"
      name="managerId"
      :text="(id) => managerName(id)"
    />
  </UFormField>
</template>
```

- «Взять» puts the other person's value into the field itself, «Вернуть мой» brings back what was typed. What is in the field is what gets sent.
- If all of the other person's values were taken, there is nothing to send. A form that does not call `save` without edits should call `reset()`: otherwise the «Вернуть мой» line
  will remain under the field. Enable a button that is disabled without edits when there is a dispute:
  `:disabled="!form.isChanged.value && Object.keys(form.disputes.value).length === 0"`.
- `text` is the other person's value in words. `true` shows it as is; an `id`, a date, a number with a unit and a list need a function, otherwise the person will see «42». Without `text` there is
  a «Показать новый» button, and the new value is seen in the field itself: use this for long text with markup and for complex fields. For a select on `useSelectSearch`, use
  `:text="managers.labelOf"`: it will fetch by itself a name that is not in the first results.
- Put it under every field of the form. If a disputed field has no line, the rejection tells the person to open the form again rather than look under the field. A switch and a list
  of two values do not need a line: if both sides moved away from the previous value, they have the same value.
- If data arrives over a socket, the line appears before «Сохранить». On rejection the form scrolls to the first disputed field by itself.
- A number being typed is safe too, though `UInputNumber` gives it to `form.state` only when the person leaves the field: until then what others have changed in untouched fields waits, and then goes
  by the rules above. Nothing is needed for it.
- For your own look, build on `form.disputes`, `form.take(name)` and `form.restore(name)`.

Without `refresh` the form expects the project to re-read the record; if nobody does, the rejections will repeat. The same if `refresh` did not
return the record: a list with incremental loading re-reads the first page, while the row may be on the third. There, re-read the record itself.

For a form without `EditDispute` lines, give the rejection toast about ten seconds: the text is long. With lines, the usual duration is enough, and a long toast would cover
the line it points to.

A neighboring endpoint often edits the same record too: a photo was uploaded, and the record has a new `updatedAt`. Have it return that value, and have the project put it into the cache (into the
session: `updateSessionUser`): otherwise the form's save will cost an extra server rejection and a read.

## A reload of the page

A new version, F5, a phone that has thrown the page away: what was typed is not lost. It needs `provideAccess` (`/access/client`): what is kept belongs to the person who is signed in.

**What was kept is only shown again. Nothing is sent by itself after the reload, no press is repeated, and what was sent comes with a warning.**

Without a line in the project:

- **`useEditForm` over a record** fills itself back: every field the person has changed, with the value it was changed from, goes the way of a live change. A field a coworker has changed since becomes the same
  dispute under the field. The form says «Вернули то, что вы вводили», with «Убрать введённое» next to it; with that line out of sight the same stands where the notices do. With `open` and a record that is there by
  itself the window opens by itself too, if it was open. A `save` that runs because the form was filled back (a `watch` that saves on a change) is refused once, with words for the person.
- **A plain `UForm`** with a `reactive` in `:state` and a handler of `@submit`, and a `useEditForm` that creates: they do not know whose record it is, so nothing goes into the fields by itself. A line above them
  says «Вы не закончили: «Позвонить утром…»», with «Вернуть» and «Убрать». The form begins at its top then, so that the line is seen. After «Вернуть» every changed field is back, whatever control it has, for the values
  go into the state; one that holds something else since is left alone until «Вернуть мои». Not answered, the line waits for the next time. Two drafts never become one: the newer alone is kept, and «Вернуть» over another
  text makes them change places.
- **Out of it:** a form without `@submit` (it may save by itself on a change); one whose `:state` is a copy made for the check (`computed(() => ({ ...state }))`), unless it comes from `useEditForm`; a form component taken by its
  path (`import Form from '@nuxt/ui/components/Form.vue'`, as some packages over Nuxt UI do): only the `UForm` of the project is known.
- **The place in what scrolls**: any box, and a `DataTable` by its row. A list read in portions is followed down, a `DataTable` up to a thousand rows deep; further down it opens at its start.

**What counts as typed** is what the person changes in the form, in the lists and calendars it opens, and in a window whose component stands inside the form's. What the project fills by itself is the start of the form. All that decides which
fields count has to be in the `state`: a tab «new / existing client» in a `ref` beside it stays as it was after «Вернуть».

**Whose form it is** is told by the page (its path and the ids in the query), the component, the ids in the props of the components around it (`orderId`, `order.id`), the title of its window and the `name` of `UForm`, as they were when it
was typed. When one of them changes under the form, the line goes with its record and is there again when he comes back to it. With no id anywhere, and always in a window without a `name`, the fields must have stood as they did before he typed: what
was typed over one row is not offered over another. Of two forms on the page that cannot be told apart neither is kept. A window with the same empty form for every row, which says neither in its props nor in its title whose it is,
offers the same words over each of them: name it, ``<UForm :name="`note-${row.id}`">``. With a name, a record changed by a coworker is still the same one.

**A window that is closed after the reload** cannot show its line, so one quiet notice says «Вы не закончили: «Новый заказ»», by the title of the window, and goes by itself.

**What was sent.** A press in the form or in its window (a button, one in the footer, Enter, `submit()` through a ref, «Да» of a question over it) counts as sending until the person types there again. When the page leaves:

- the write was answered, or the handler of `@submit` has ended without one (a search): it is done, and nothing is kept;
- it was refused by a 4xx or by the check of the fields, or the device was offline at the press: an ordinary draft;
- anything else, a write on its way, a lost answer, a 5xx, a press that has not come to a write yet: «Вы уже отправляли это. Проверьте, не записалось ли», with «Вернуть» and «Убрать». After «Вернуть» the warning stays until the form is
  sent. A warning too many is cheap; for money it is the only guard, since a new idempotency key is made for each opening of a window.

It hears the writes the package counts (`/version`): `$fetch`, `fetch`, `/uploads/client`, not your own `XMLHttpRequest`. With `stack.version: false` nobody hears them, and forms that create are not offered at all. A button in the form that only looks
something up with a POST ends the draft as a save does: make it a GET.

The rest takes a line, `useKept` from `/keep`: the field of a chat, a wizard, chosen ticks, the tab of a card, a window. It comes back by itself: you have named it.

```vue
<script setup lang="ts">
import { useKept } from '@mttzzz/nuxt-stack/keep'
import KeptNote from '@mttzzz/nuxt-stack/keep/note'

const reply = ref('')
useKept(() => `reply-${orderId}`, reply)

const openId = ref<string>()
useKept('card', openId)

const draft = reactive({ model: 'small', prompt: '', lines: [] as Line[] })
const kept = useKept('wizard', draft, { fits: ({ model }) => models.includes(model) })
const create = () => kept.sending(() => $fetch('/api/works', { method: 'POST', body: draft }))
</script>

<template>
  <KeptNote :of="kept" />
</template>
```

- **A form that creates something wraps its write in `kept.sending(() => …)`**, which returns what the call returns. Without it a lost answer looks like an unfinished draft, and the second press makes a second record. With it
  the rules are those of a `UForm`, and `KeptNote` asks.
- The key as a function for a component that stays while what it is about changes: each has its own draft.
- It is kept while it differs from the value it has at the call, and is back before the next line of the setup. Call it before a `watch` that saves: that one is not woken then.
- `fits` is the word for «this no longer fits»: a schema (`schema.safeParse(value).success`), a model that is still on the list. `false` drops it whole. Without `fits` the package compares with the
  first value: a field that is gone or is of another kind is dropped, the rest comes back. The same goes for the forms.
- `kept.forget()` after a save that leaves the value where it is; one that empties it needs nothing. `kept.undo()` throws away what has come back; `isReturned`, `isSent`, `missing` and `files` are for a word of your
  own. A chat needs none: the words in its field speak for themselves.
- Hundreds of kilobytes are fine, sets, maps and dates too: nothing is written while a person types, only as the page leaves or is hidden. What the browser kills at once, in front of the person, is lost, and so is what its
  storage does not take (some 5 million characters, in Safari fewer).

**Never kept**, and the word then says «Введите заново: API-ключ», by the label of the field, or «Вернулось не всё» where it has none:

- `type="password"`, also once it is shown; `autocomplete` of passwords, one-time codes and cards;
- a field whose label, `hint`, placeholder, name or key in the state calls it a secret: a password, a secret, a token, an API, access or private key, a pin, `otp`, `cvv`, credentials, a cookie, a number of a card, «ключ», and a
  code from a letter or an SMS, of access, of a confirmation, a webhook, «учётные данные». A code of a country or of goods is none;
- a typed value that looks like one: a run of twenty letters and digits, a PEM, `Bearer …`, an address with a password in it; also in the middle of a description, where a link does not count.
  The number of an account (IBAN) is none. `autocomplete="off"` is no sign: Nuxt UI gives it to every `UInput`;
- files: the word names them, «Файлы выберите заново: …»;
- what you mark. **Salaries, bank details and the like are yours to mark:** the package cannot know them.

```vue
<UFormField name="salary" label="Оклад" data-kept="never"><UInput v-model="state.salary" /></UFormField>
<UFormField name="place" label="Ключ на схеме" data-kept="always"><UInput v-model="state.place" /></UFormField>
```

`data-kept` goes on a field, around it or on the whole `UForm`; `useEditForm({ keep: { never: ['salary'], always: ['place'] } })` says the same by the names of the fields, `keep: false` keeps nothing. Give a marked
control a `name` (`UFormField` does): one that cannot be found among the fields keeps the whole form out. A secret stays one after its field has left the page with its tab, whatever the address by then. A field that is only shown (`readonly`, `disabled`) keeps nothing
out but itself.

**How long:** until a save, a reset, a window closed by the person, «Убрать», signing out, a day. Only for a reload of this very tab, also one through the error page of the browser while the network is away (within ten minutes; the same address entered again in this tab counts as well): it lies in `sessionStorage` while there is no page, and a copy of
the tab or one opened anew gets nothing. Another person gets nothing, nor does an «enter as» visit, and nothing is kept in one. Where one person works in several accounts and switches between them without signing in,
name the present one, and what was typed in one stays out of the other: `provideAccess({ session, abilities, account: () => account.value?.id })`, `undefined` while it is not known. With a storage that is forbidden or full
all is as without it.

**A page that asks «leave?»** need not ask about what comes back:

```ts
useEventListener(window, 'beforeunload', (event) => {
  if (form.isChanged.value && !form.kept.isKept()) event.preventDefault()
})
```

`isKept()` of a form or of `useKept` is `true` only while the package itself reloads the page («Обновить», the next page after a rollout), and only if all of it will be back: with a secret or a file left out it is `false`. F5 cannot be told from closing the tab, where all is lost, so there the
question stays.

What does not come back: a `CalendarDate` in a field that was empty (the package does not know the class; keep a string), a window of a component of your own without a line, a field outside any `UForm` or
`useEditForm` without a line.

A part of it off: `stack: { keep: { forms: false } }` leaves out plain forms, `edits: false` `useEditForm`, `scroll: false` the place; `keep: false` all of it. In `bun test` of a project nothing is kept.

## Server

```ts
import { assertNotStale } from '@mttzzz/nuxt-stack/errors/server'

const { updatedAt, ...changes } = await readValidatedBody(event, userPatchSchema)
const current = await db.query.users.findFirst({ where: { id }, columns: { updatedAt: true } })
assertNotStale(current?.updatedAt, updatedAt)
```

- **`.partial()` in zod does not remove `.default()`.** `schema.partial().parse({ name })` will also return the defaults of the other fields, and editing one field
  will reset them. In the edit schema use `.optional()`, and let the database column hold the default.
- **A field missing from the endpoint's schema is silently dropped by zod**, and the form will answer «сохранено». The endpoint and the form must share one schema; cover this with a table-driven test: "every
  form field is saved".
- If an endpoint writes to two tables, check the version of both records: the `updatedAt` of one will not notice an edit of the second made on another page.
- Without `updatedAt` in the body there is no check: the same endpoint works for a switch in a table.
- The check and the write are two queries, and a third can slip in between them. Where this matters, repeat the condition in `UPDATE … WHERE updated_at = …`, and on zero rows
  throw `staleRecordError()`.
- Send mutually exclusive flags together: one changed without the other will leave the record with both.

## Own profile

The form takes the profile from the session, and the session is not reread immediately. `updateSessionUser(authClient, saved)` from `/access/client` puts the endpoint's response into the Better Auth store and asks to reread the rest:

```ts
const form = useEditForm({ record: () => session.value.data?.user, fields: (user) => ({ name: user?.name ?? '' }) })
await form.save(async (changes, updatedAt) => {
  const saved = await $fetch<Profile>('/api/profile', { method: 'PATCH', body: { ...changes, updatedAt } })
  updateSessionUser(authClient, saved)
  return saved
})
```

The response arrives from JSON, so dates in the store become strings, even if the type says `Date`: convert them yourself before `updateSessionUser` or when displaying them.

## Check in the project

Hold the read while the form is closed and opened again: "saved → left → came back → saved" and "two saves in a row". Release it only after the loading state is visible on screen: otherwise the test is green even on a broken form.
