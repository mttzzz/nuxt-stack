<script setup lang="ts">
/* A plain `UForm` over a `reactive`. `?late`: filled by an answer, after so many ms. `?filled`: with something from the start. `?auto`: saves on every change, and nobody submits it.
   `?named`: whose it is, by the `name` of the form. */
const { query } = useRoute()
const empty = {
  name: '',
  about: '',
  owner: undefined as number | undefined,
  city: undefined as string | undefined,
  street: undefined as string | undefined,
  count: undefined as number | undefined,
  isUrgent: false,
  isPaid: false,
  kind: 'one',
  tags: [] as string[],
  text: '',
  day: '',
  rows: [{ title: '' }],
  file: undefined as File | undefined,
}
const state = reactive({
  ...structuredClone(empty),
  ...('filled' in query && { city: 'Минск', street: 'Немига' }),
})
const STREETS: Record<string, string[]> = { Минск: ['Немига', 'Сурганова'], Брест: ['Гоголя', 'Ленина'] }
/* As forms do it: a list that depends on another one starts anew. */
watch(
  () => state.city,
  () => (state.street = undefined),
)
const said = ref('')
async function send(): Promise<void> {
  try {
    await writeClient({ ...state })
    said.value = 'Сохранено'
  } catch {
    said.value = 'Не сохранено'
  }
}
if ('auto' in query) watch(state, send)
onMounted(async () => {
  if ('late' in query) {
    await new Promise((resolve) => setTimeout(resolve, Number(query.late || 0)))
    const { name, note } = await readClient()
    Object.assign(state, { name, about: note })
  }
})
const reset = () => Object.assign(state, structuredClone(empty))
function choose(event: Event): void {
  state.file = (event.target as HTMLInputElement).files?.[0]
}
Object.assign(window, { stateOf: () => JSON.parse(JSON.stringify(state)) })
</script>

<template>
  <main class="mx-auto max-w-lg p-4">
    <UForm
      :name="'named' in query ? 'client-1' : undefined"
      :state="state"
      class="space-y-4"
      v-on="'auto' in query ? {} : { submit: send }"
    >
      <UFormField
        label="Название"
        name="name"
        ><UInput
          v-model="state.name"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Описание"
        name="about"
        ><UTextarea
          v-model="state.about"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Ответственный"
        name="owner"
        ><USelectMenu
          v-model="state.owner"
          value-key="value"
          :items="PEOPLE"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Город"
        name="city"
        ><USelect
          v-model="state.city"
          :items="Object.keys(STREETS)"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Улица"
        name="street"
        ><USelect
          v-model="state.street"
          :items="STREETS[state.city ?? ''] ?? []"
          class="w-full"
      /></UFormField>
      <UFormField
        label="Количество"
        name="count"
        ><UInputNumber
          v-model="state.count"
          class="w-full"
      /></UFormField>
      <UFormField name="isUrgent"
        ><USwitch
          v-model="state.isUrgent"
          label="Срочно"
      /></UFormField>
      <UCheckbox
        v-model="state.isPaid"
        label="Оплачено"
      />
      <UFormField name="kind"
        ><URadioGroup
          v-model="state.kind"
          :items="['one', 'two']"
      /></UFormField>
      <UFormField
        label="Метки"
        name="tags"
        ><UInputTags
          v-model="state.tags"
          class="w-full"
      /></UFormField>
      <UFormField
        label="День"
        name="day"
        ><UInput
          v-model="state.day"
          type="date"
      /></UFormField>
      <div data-testid="editor">
        <UEditor
          v-model="state.text"
          content-type="html"
          class="min-h-20"
        />
      </div>
      <UInput
        v-for="(row, index) in state.rows"
        :key="index"
        v-model="row.title"
        :aria-label="`Строка ${index + 1}`"
      />
      <UButton
        label="Добавить строку"
        variant="outline"
        @click="state.rows.push({ title: '' })"
      />
      <input
        type="file"
        aria-label="Файл"
        @change="choose"
      />
      <div>
        <UButton
          type="submit"
          label="Сохранить"
        />
        <UButton
          label="Сбросить"
          variant="ghost"
          @click="reset"
        />
      </div>
      <output>{{ said }}</output>
    </UForm>
  </main>
</template>
