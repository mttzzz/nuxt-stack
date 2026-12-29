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
