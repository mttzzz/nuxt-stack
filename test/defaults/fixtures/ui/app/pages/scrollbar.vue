<script setup lang="ts">
/* Everything that scrolls, in one window of 1280×800, so that the mouse reaches each without scrolling the page. */
const isOpen = ref(false)
const isTall = ref(true)
const isGone = ref(false)
const clicks = ref(0)
const picked = ref<number>()
const chosen = ref<number>()
const note = ref(Array.from({ length: 30 }, (_, index) => `строка заметки ${index + 1}`).join('\n'))
const count = ref(8)
const rows = computed(() =>
  Array.from({ length: count.value }, (_, index) => ({ id: String(index + 1), name: `Строка ${index + 1}` })),
)
const COLUMNS = [
  { accessorKey: 'id', header: '№' },
  { accessorKey: 'name', header: 'Название' },
]
const ITEMS = Array.from({ length: 40 }, (_, index) => ({ label: `Вариант ${index + 1}`, value: index }))
const TABS = Array.from({ length: 14 }, (_, index) => ({ label: `Вкладка ${index + 1}`, value: String(index) }))

/* The next page arrives as the end is near. */
function more(event: Event): void {
  const { scrollTop, clientHeight, scrollHeight } = event.target as HTMLElement
  if (scrollTop + clientHeight > scrollHeight - 100 && count.value === 8) count.value = 24
}
</script>

<template>
  <div class="flex w-full flex-wrap items-start gap-4 p-4">
    <div
      data-testid="box"
      class="border-default h-40 w-64 overflow-auto border"
    >
      <div data-testid="inner">
        <button
          v-for="line in isTall ? 20 : 2"
          :key="line"
          class="block h-8 w-full text-left"
          @click="clicks += 1"
        >
          кнопка {{ line }}
        </button>
      </div>
    </div>

    <div
      data-testid="outer"
      class="h-64 w-48 overflow-auto"
    >
      <div
        data-testid="nested"
        class="h-32 overflow-auto"
      >
        <p class="h-96">внутри</p>
      </div>
      <p class="h-96">снаружи</p>
    </div>

    <div
      data-testid="cut"
      class="h-24 w-32 overflow-hidden"
    >
      <div
        data-testid="cut-child"
        class="h-48 overflow-auto"
      >
        <p class="h-[600px]">обрезано</p>
      </div>
    </div>

    <div
      v-for="own in [
        { id: 'hidden', class: '[scrollbar-width:none]' },
        { id: 'kept', class: '[scrollbar-width:thin]' },
      ]"
      :key="own.id"
      :data-testid="own.id"
      class="size-24 overflow-auto"
      :class="own.class"
    >
      <p class="h-96">{{ own.id }}</p>
    </div>

    <div
      data-testid="gutter"
      class="h-32 w-64 overflow-auto [scrollbar-gutter:stable]"
    >
      <table
        data-testid="gutter-table"
        class="w-full table-fixed"
      >
        <tbody>
          <tr
            v-for="line in isTall ? 20 : 2"
            :key="line"
          >
            <td>{{ line }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <UTable
      data-testid="virtual"
      :data="rows"
      :columns="COLUMNS"
      sticky
      virtualize
      class="h-64 w-96 [scrollbar-gutter:stable]"
      @scroll.passive="more"
    />

    <div
      data-testid="smooth"
      class="h-32 w-32 overflow-auto scroll-smooth"
    >
      <p class="h-[2000px]">плавно</p>
    </div>

    <div
      data-testid="chat"
      class="flex h-32 w-32 flex-col-reverse overflow-auto"
    >
      <p
        v-for="line in 30"
        :key="line"
        class="shrink-0"
      >
        сообщение {{ line }}
      </p>
    </div>

    <textarea
      v-model="note"
      data-testid="note"
      aria-label="заметка"
      class="h-24 w-48 resize-y overflow-auto"
    />

    <div
      v-if="!isGone"
      data-testid="fleeting"
      class="size-24 overflow-auto"
    >
      <p class="h-96">уйдёт</p>
    </div>

    <dialog
      open
      data-testid="native"
      class="static m-0 size-24 overflow-auto"
    >
      <p class="h-96">родной диалог</p>
    </dialog>

    <UTabs
      data-testid="tabs"
      :items="TABS"
      :content="false"
      class="w-96"
    />

    <USelect
      v-model="picked"
      :items="ITEMS"
      aria-label="список"
      class="w-40"
    />
    <USelectMenu
      v-model="chosen"
      value-key="value"
      :items="ITEMS"
      aria-label="список с поиском"
      class="w-40"
    />
    <output data-testid="picked">{{ picked ?? '-' }} {{ chosen ?? '-' }}</output>
    <output data-testid="clicks">{{ clicks }}</output>
    <UButton
      data-testid="open"
      label="Окно"
      @click="isOpen = true"
    />
    <UButton
      data-testid="shrink"
      label="Короче"
      @click="isTall = !isTall"
    />
    <UButton
      data-testid="remove"
      label="Убрать"
      @click="isGone = true"
    />

    <div class="h-[2000px] w-full" />

    <UModal
      v-model:open="isOpen"
      title="Окно"
    >
      <template #body>
        <UInput aria-label="в окне" />
        <p
          v-for="line in 60"
          :key="line"
        >
          {{ line }}
        </p>
      </template>
    </UModal>
  </div>
</template>
