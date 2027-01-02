<script setup lang="ts">
/* What takes a line: no form of the package is around it. */
import { useKept } from '@mttzzz/nuxt-stack/keep'
import KeptNote from '@mttzzz/nuxt-stack/keep/note'

const reply = ref('')
const letter = useKept('reply', reply)

const tab = ref('first')
useKept('tab', tab)

const ticks = ref(new Set<number>())
useKept('ticks', ticks)
const day = ref<Date>()
const dated = useKept('day', day)

const openId = ref<number>()
useKept('card', openId)

const draft = reactive({
  model: 'one',
  prompt: '',
  script: [] as { key: string; words: string; at: { from: number; to: number } }[],
  day: undefined as Date | undefined,
  mask: undefined as File | undefined,
})
const MODELS = ['one', 'two']
const wizard = useKept('wizard', draft, { fits: ({ model }) => MODELS.includes(model) })
Object.assign(window, {
  fill(lines: number) {
    draft.model = 'two'
    draft.prompt = 'Кот на крыше'
    draft.day = new Date(1_800_000_000_000)
    draft.script = Array.from({ length: lines }, (_, index) => ({
      key: `line-${index}`,
      words: `Реплика ${index} `.repeat(10),
      at: { from: index, to: index + 1 },
    }))
  },
  attach: () => (draft.mask = new File(['x'], 'маска.png')),
  draftOf: () => JSON.parse(JSON.stringify(draft)),
  dayOf: () => draft.day?.getTime(),
  wizard,
  letter,
  dated,
  tick: () => ticks.value.add(4),
  ticksOf: () => [...ticks.value],
  spoilDay: () => (day.value = new Date('нет')),
  isDay: () => day.value?.getTime(),
})
</script>

<template>
  <main class="space-y-4 p-4">
    <UTextarea
      v-model="reply"
      aria-label="Ответ"
    />
    <UButton
      label="Отправить"
      @click="reply = ''"
    />
    <UButton
      label="Запомнить"
      @click="letter.forget()"
    />
    <UTabs
      v-model="tab"
      :content="false"
      :items="[
        { label: 'Первая', value: 'first' },
        { label: 'Вторая', value: 'second' },
      ]"
    />
    <UButton
      label="Карточка 7"
      @click="openId = 7"
    />
    <UModal
      :open="openId !== undefined"
      :title="`Карточка ${openId}`"
      @update:open="openId = undefined"
    />
    <KeptNote :of="wizard" />
    <p data-testid="prompt">{{ draft.prompt }}</p>
  </main>
</template>
