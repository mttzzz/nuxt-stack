<script setup lang="ts">
/* What a first screen takes of the rows: the value field bare, as in the head, the switch without its words, as on a tile, and the
   Telegram window as a tile opens it: mounted already open. */
import { computed, defineAsyncComponent, shallowRef } from 'vue'

import { provideProfile } from '../../node_modules/@mttzzz/nuxt-stack/src/profile/context.ts'
import SwitchControl from '../../node_modules/@mttzzz/nuxt-stack/src/profile/switch-control.vue'
import ValueField from '../../node_modules/@mttzzz/nuxt-stack/src/profile/value-field.vue'
import { langRow, phoneRow, soundRow, telegramRow } from '../sections.ts'

const TelegramWindow = defineAsyncComponent(
  () => import('../../node_modules/@mttzzz/nuxt-stack/src/profile/telegram-window.vue'),
)

/* No sections here: nothing is opened. */
provideProfile(
  computed(() => false),
  () => false,
  () => undefined,
  () => false,
)
const phone = computed(() => phoneRow())
const lang = computed(() => langRow())
const sound = computed(() => soundRow())
const telegram = computed(() => telegramRow())
const isTelegram = shallowRef(false)
</script>

<template>
  <main class="mx-auto flex w-full max-w-lg flex-col gap-4 p-4">
    <h1 class="text-xl font-semibold text-highlighted">Шапка</h1>
    <dl class="flex flex-col gap-3">
      <div data-row="phone">
        <dt class="text-xs text-toned">{{ phone.label }}</dt>
        <dd>
          <ValueField
            :row="phone"
            is-bare
          />
        </dd>
      </div>
      <div data-row="login">
        <dt class="text-xs text-toned">Почта для входа</dt>
        <dd>
          <ValueField
            :row="{
              id: 'login',
              kind: 'text',
              label: 'Почта для входа',
              value: 'anna@example.com',
              locked: 'Меняет администратор',
            }"
            is-bare
          />
        </dd>
      </div>
      <div data-row="lang">
        <dt class="text-xs text-toned">{{ lang.label }}</dt>
        <dd>
          <ValueField
            :row="lang"
            is-bare
          />
        </dd>
      </div>
    </dl>
    <div
      class="flex items-center justify-between gap-4"
      data-row="sound"
    >
      <span class="text-sm text-highlighted">{{ sound.label }}</span>
      <SwitchControl :row="sound" />
    </div>
    <UButton
      label="Окно Telegram"
      class="self-start max-sm:min-h-10"
      @click="isTelegram = true"
    />
    <TelegramWindow
      v-if="isTelegram"
      v-model:open="isTelegram"
      :row="telegram"
    />
  </main>
</template>
