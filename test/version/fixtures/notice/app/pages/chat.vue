<script setup lang="ts">
/* A conversation as portals have it: the messages scroll, the field stands under them and grows with what is typed. `?editor`: a field of rich
   text, in a box that scrolls once it is full. `?messages`: how many; with few the feed does not scroll. */
const hasEditor = useRoute().query.editor !== undefined
const feed = useTemplateRef('feed')
const text = ref('')
const messages = ref(
  Array.from({ length: Number(useRoute().query.messages ?? 24) }, (_, index) => ({
    id: index,
    isOwn: index % 3 === 1,
    text: index % 2 ? 'Отгрузим в четверг, накладная будет утром.' : 'Добрый день! Когда ждать заказ?',
  })),
)
onMounted(() => feed.value?.scrollTo({ top: feed.value.scrollHeight }))
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel :ui="{ body: 'p-0 sm:p-0 gap-0 sm:gap-0' }">
      <template #header><UDashboardNavbar title="Переписка" /></template>
      <template #body>
        <div
          ref="feed"
          data-testid="feed"
          class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4"
        >
          <div
            v-for="message in messages"
            :key="message.id"
            class="bg-elevated flex max-w-4/5 items-center gap-2 rounded-lg px-3 py-2 text-sm"
            :class="message.isOwn && 'self-end bg-accented'"
          >
            {{ message.text }}
            <UButton
              icon="i-lucide-reply"
              size="xs"
              variant="ghost"
              color="neutral"
              :aria-label="`Ответить на ${message.id}`"
            />
          </div>
        </div>
        <form
          data-testid="composer"
          class="border-default flex items-end gap-2 border-t p-3"
          @submit.prevent
        >
          <div
            v-if="hasEditor"
            data-testid="box"
            class="max-h-40 flex-1 overflow-y-auto"
          >
            <div
              contenteditable="true"
              role="textbox"
              aria-label="Сообщение"
              class="whitespace-pre-wrap outline-none"
            />
          </div>
          <UTextarea
            v-else
            v-model="text"
            autoresize
            :rows="1"
            :maxrows="6"
            placeholder="Сообщение"
            aria-label="Сообщение"
            class="flex-1"
          />
          <UButton
            type="submit"
            icon="i-lucide-send"
            aria-label="Отправить"
          />
        </form>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
