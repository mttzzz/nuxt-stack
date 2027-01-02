<script setup lang="ts">
/* `useKept` where the key moves, where the write is its own, and where two of one name stand. */
import { useKept } from '@mttzzz/nuxt-stack/keep'
import KeptNote from '@mttzzz/nuxt-stack/keep/note'

const orderId = ref(1)
const reply = ref('')
useKept(() => `reply-${orderId.value}`, reply)

const draft = reactive({ name: '', count: 1 })
const kept = useKept('order', draft)
const said = ref('')
async function create(): Promise<void> {
  said.value = ''
  try {
    await kept.sending(() => writeClient({ ...draft }))
    Object.assign(draft, { name: '', count: 1 })
    said.value = 'Создано'
  } catch {
    said.value = 'Не создано'
  }
}

const [shell, page] = [ref(''), ref('')]
useKept('twice', shell)
useKept('twice', page)
Object.assign(window, { shellOf: () => [shell.value, page.value] })
</script>

<template>
  <main class="p-4">
    <UButton
      label="Другой заказ"
      @click="orderId = orderId === 1 ? 2 : 1"
    />
    <UInput
      v-model="reply"
      aria-label="Ответ по заказу"
    />
    <div
      class="mt-4 flex flex-col gap-6"
      data-testid="column"
    >
      <p>Заказ</p>
      <KeptNote :of="kept" />
      <UInput
        v-model="draft.name"
        aria-label="Что заказать"
      />
      <UButton
        label="Создать заказ"
        @click="create"
      />
    </div>
    <UInput
      v-model="page"
      aria-label="Дважды"
    />
    <div
      class="w-60 overflow-x-auto"
      data-testid="wide"
    >
      <p class="w-[900px]">Широкая строка</p>
    </div>
    <output>{{ said }}</output>
  </main>
</template>
