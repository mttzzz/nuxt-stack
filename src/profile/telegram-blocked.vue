<script setup lang="ts">
/* A STOPPED BOT: what the person does in Telegram. */

const { bot } = defineProps<{ bot: string }>()
</script>

<template>
  <div class="rounded-xl bg-warning/10 p-4 text-sm text-default ring ring-warning/30">
    <p class="font-medium text-highlighted">Вы остановили нашего бота в Telegram (@{{ bot }})</p>
    <ol class="mt-2 flex list-decimal flex-col gap-1 ps-5">
      <li>Откройте чат с ботом.</li>
      <li>Нажмите «Запустить» или «Разблокировать».</li>
      <li>Вернитесь сюда: мы заметим сами.</li>
    </ol>
  </div>
</template>
