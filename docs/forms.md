# Формы правки

Форма, которая отправляет запись целиком, возвращает старое поверх нового: коллега сменил статус, пока она была открыта; окно открыли снова
раньше, чем перечиталась таблица. `useEditForm` из `/forms` отправляет только изменённое и сливает новые данные с набранным.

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
      :disabled="!form.isChanged.value"
      >Сохранить</UButton
    >
  </UForm>
</template>
```

- **`record`** — запись из кеша запроса или строка из свежего списка по `id`, а не снимок по щелчку: снимок не обновляется. Сменился `id` —
  форма заполняется заново. Запись пропала — форма остаётся как есть.
- **`id`** — ключ записи, если он не `id`: `id: (row) => row.projectId`. У единственной записи, например настроек, — `id: () => 'settings'`.
- **`fields`** — поля формы по записи; без записи — пустая форма, так же и у окна «создать». Дата, список и вложенный объект сравниваются по
  содержимому. Случайный ключ строки (`key: crypto.randomUUID()`) сюда не кладите: список выглядел бы изменённым при каждом чтении.
- **`refresh`** — перечитать запись. Обязательна, если ручка сверяет `updatedAt`: см. ниже.
- **`open: Ref<boolean>`** — для окна: каждое открытие заполняет форму заново.
- **`save(send)`** — `send` получает изменённое и `updatedAt`. **Верните из него ответ ручки**, запись или её часть с `updatedAt`: без него
  следующее сохранение уйдёт с прежней датой. Набранное, пока запрос летел, остаётся; второе сохранение ждёт первого, а двойной щелчок —
  один запрос.
- **`changes()`** — то же изменённое, без отправки; пустой объект — сохранять нечего. Очищенное до `undefined` поле уходит как `null`.

### Запись изменил коллега

Сервер сверяет запись целиком и отказывает на любую чужую правку, а человеку важна только та, что в его поле. Поэтому на 409 `STALE_RECORD`
форма зовёт `refresh` и решает сама:

- коллега изменил другое поле — правка уходит повторно, человек ничего не замечает;
- запись прошла с первого раза, а ответ потерялся — это успех, второй раз она не пишется;
- изменил то же поле — отказ. Набранное остаётся, и следующее «Сохранить» — уже решение человека. О споре, который форма видит без сервера,
  она говорит тем же отказом, не отправляя запрос.

Без `refresh` форма ждёт, что запись перечитает проект; если этого никто не сделает, отказы будут повторяться.

Ту же запись часто правит и соседняя ручка: загрузили фото — у записи новый `updatedAt`. Пусть она его возвращает, а проект кладёт в кеш: иначе
сохранение формы обойдётся лишним отказом сервера и чтением.

## Сервер

```ts
import { assertNotStale } from '@mttzzz/nuxt-stack/errors/server'

const { updatedAt, ...changes } = await readValidatedBody(event, userPatchSchema)
const current = await db.query.users.findFirst({ where: { id }, columns: { updatedAt: true } })
assertNotStale(current?.updatedAt, updatedAt)
```

- **`.partial()` в zod не снимает `.default()`.** `schema.partial().parse({ name })` вернёт и умолчания остальных полей, и правка одного поля
  сбросит их. В схеме правки — `.optional()`, а умолчание держит колонка базы.
- Без `updatedAt` в теле сверки нет: та же ручка годится переключателю в таблице.
- Сверка и запись — два запроса, между ними успевает третий. Где это важно, повторите условие в `UPDATE … WHERE updated_at = …`, а на ноль строк
  бросьте `staleRecordError()`.
- Взаимоисключающие флаги отправляйте вместе: изменённый один без другого оставит запись с обоими.

## Свой профиль

Профиль форма берёт из сессии, а та перечитывается не сразу. `updateSessionUser(authClient, saved)` из `/access/client` кладёт ответ ручки в
стор Better Auth и просит перечитать остальное:

```ts
const form = useEditForm({ record: () => session.value.data?.user, fields: (user) => ({ name: user?.name ?? '' }) })
await form.save(async (changes, updatedAt) => {
  const saved = await $fetch<Profile>('/api/profile', { method: 'PATCH', body: { ...changes, updatedAt } })
  updateSessionUser(authClient, saved)
  return saved
})
```

## Проверить в проекте

Чтение придержать, пока форма закрывается и открывается снова: «сохранил → ушёл → вернулся → сохранил» и «два сохранения подряд». Отпускайте
его только после того, как на экране видна загрузка: иначе тест зелёный и на сломанной форме.
