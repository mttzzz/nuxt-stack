<script setup lang="ts">
import { useTelegramRow } from '@mttzzz/nuxt-stack/telegram/client'

/* What `<ProfileBoard>` does with the row, in plain buttons. */
const row = useTelegramRow({ without: 'Сообщения будут приходить на почту' })
const link = ref('')
const trial = ref('')
const connect = async () => {
  link.value = (await row.value!.invite()).url
}
const check = async () => {
  try {
    const answer = await row.value!.check!()
    trial.value = `${String(answer.isOk)} ${answer.text}`
  } catch (error) {
    trial.value = `failed ${(error as { data: { message: string } }).data.message}`
  }
}
</script>

<template>
  <p v-if="!row">нет строки</p>
  <main v-else>
    <p data-state>{{ row.state }}</p>
    <p data-row>{{ row.label }} | {{ row.account }} | {{ row.bot }} | {{ row.without }}</p>
    <p data-last>{{ row.last }}</p>
    <a
      data-link
      :href="link"
      >{{ link }}</a
    >
    <p data-trial>{{ trial }}</p>
    <button
      data-connect
      @click="connect"
    >
      Подключить
    </button>
    <button
      data-refresh
      @click="row.refresh()"
    >
      Обновить
    </button>
    <button
      data-check
      @click="check"
    >
      Проверить
    </button>
    <button
      data-disconnect
      @click="row.disconnect!()"
    >
      Отключить
    </button>
  </main>
</template>
