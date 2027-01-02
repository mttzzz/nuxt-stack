<script setup lang="ts">
/* How portals send and fill their forms, each a little differently. */
import { useEditForm } from '@mttzzz/nuxt-stack/forms'

const said = ref('')
const read = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const attempt = async (run: () => Promise<unknown>) => {
  said.value = ''
  await run().then(
    () => (said.value = 'Готово'),
    () => (said.value = 'Не вышло'),
  )
}

/* Its own button reads before it writes. */
const pay = reactive({ sum: '', about: '' })
const payLater = () => attempt(() => read(2000).then(() => writeClient({ ...pay })))

/* A search writes nothing. */
const filter = reactive({ text: '' })

/* A row chosen beside it. */
const rowId = ref('a')
const note = reactive({ text: '' })

/* A window over a state that outlives it. */
const isOpen = ref(false)
const project = reactive({ name: '', webhookSecret: '', about: '' })

/* A payment changes what the window starts from. */
const isProlong = ref(false)
const prolong = reactive({ until: localStorage.getItem('until') ?? '1 января', sum: '' })
async function prolongIt(): Promise<void> {
  localStorage.setItem('until', '1 февраля')
  await writeClient({ about: 'долго', sum: prolong.sum })
}

/* The press that chooses the record opens the window over it. */
const clients = ref<Client[]>([])
onMounted(async () => (clients.value = [await readClient()]))
const chosenId = ref<number>()
const isEditing = ref(false)
const client = useEditForm({
  record: () => clients.value.find(({ id }) => id === chosenId.value),
  fields: (one) => ({ name: one?.name ?? '', salary: one?.salary ?? '' }),
  open: isEditing,
  keep: { never: ['salary'] },
})
function edit(id: number): void {
  chosenId.value = id
  isEditing.value = true
}

/* A tab is a value of the form too. */
const kind = reactive({ tab: 'new', name: '' })
</script>

<template>
  <main class="space-y-6 p-4">
    <UButton
      label="Посторонняя запись"
      @click="attempt(() => writeClient({ about: 'чужое' }))"
    />
    <div>
      <UForm
        name="pay"
        :state="pay"
        @submit="() => {}"
      >
        <UInput
          v-model="pay.sum"
          aria-label="Сумма"
        />
        <UInput
          v-model="pay.about"
          aria-label="За что"
        />
        <UButton
          label="Заплатить"
          @click="payLater"
        />
      </UForm>
    </div>
    <div>
      <UForm
        name="filter"
        :state="filter"
        @submit="said = 'Найдено'"
      >
        <UInput
          v-model="filter.text"
          aria-label="Что искать"
        />
        <UButton
          type="submit"
          label="Найти"
        />
      </UForm>
    </div>
    <div>
      <UButton
        v-for="id in ['a', 'b']"
        :key="id"
        :label="`Строка ${id}`"
        @click="rowId = id"
      />
      <UForm
        :name="`note-${rowId}`"
        :state="note"
        @submit="() => {}"
      >
        <UInput
          v-model="note.text"
          aria-label="О строке"
        />
      </UForm>
    </div>
    <UButton
      label="Новый проект"
      @click="isOpen = true"
    />
    <UModal
      v-model:open="isOpen"
      title="Новый проект"
    >
      <template #body>
        <UForm
          :state="project"
          @submit="() => {}"
        >
          <UFormField
            label="Название проекта"
            name="name"
            ><UInput v-model="project.name"
          /></UFormField>
          <UFormField
            label="Секрет вебхука"
            name="webhookSecret"
            ><UInput v-model="project.webhookSecret"
          /></UFormField>
          <UInput
            model-value="https://hooks.example.com/in/a1b2c3d4e5f6a7b8c9d0e1f2"
            aria-label="Webhook URL"
            readonly
          />
        </UForm>
      </template>
    </UModal>
    <UButton
      label="Продлить"
      @click="isProlong = true"
    />
    <UModal
      v-model:open="isProlong"
      title="Продлить"
    >
      <template #body>
        <UForm
          :state="prolong"
          @submit="prolongIt"
        >
          <p>{{ prolong.until }}</p>
          <UInput
            v-model="prolong.sum"
            aria-label="Сумма продления"
          />
          <UButton
            type="submit"
            label="Оплатить продление"
          />
        </UForm>
      </template>
    </UModal>
    <UButton
      v-for="one in clients"
      :key="one.id"
      :label="`Изменить ${one.id}`"
      @click="edit(one.id)"
    />
    <UModal
      v-model:open="isEditing"
      title="Карточка клиента"
    >
      <template #body>
        <UForm :state="client.state">
          <UInput
            v-model="client.state.name"
            aria-label="Имя клиента"
          />
          <UFormField
            label="Оклад"
            name="salary"
            ><UInput v-model="client.state.salary"
          /></UFormField>
        </UForm>
      </template>
    </UModal>
    <div>
      <UForm
        name="kind"
        :state="kind"
        @submit="() => {}"
      >
        <UTabs
          v-model="kind.tab"
          :content="false"
          :items="[
            { label: 'Новый', value: 'new' },
            { label: 'Прежний', value: 'old' },
          ]"
        />
      </UForm>
    </div>
    <output>{{ said }}</output>
  </main>
</template>
