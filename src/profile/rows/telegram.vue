<script setup lang="ts">
/* TELEGRAM IN THREE STATES: not connected, connected, and stopped by the person inside Telegram, with what to do about it. */

import { computed } from 'vue'

import ProfileButton from '../button.vue'
import Connection from '../connection.vue'
import { useProfileContext } from '../context.ts'
import TelegramBlocked from '../telegram-blocked.vue'
import type { ProfileIcon, TelegramRow } from '../types.ts'
import { useCheck, usePolling } from '../use-telegram.ts'
import { useQuestion, useWindow } from '../use-window.ts'
import { useWrite } from '../use-write.ts'
import { SendIcon } from './icons.ts'

const { row, icon = undefined } = defineProps<{
  row: TelegramRow
  /** Of the section: the portal's end of the line. */ icon?: ProfileIcon | undefined
}>()

const context = useProfileContext()
const isLit = computed(() => context.saved.value === row.id)
const { component: Window, isOpen, open, failure: unopened } = useWindow(() => import('../telegram-window.vue'))
const {
  component: Question,
  isOpen: isAsked,
  asked,
  ask,
  yes,
  failure: unasked,
} = useQuestion(() => import('../question-window.vue'))
const { result, failure: checkFailure, isRunning: isChecking, check } = useCheck(() => row)
const { run, failure, isRunning } = useWrite(() => row.id, 'Не получилось отключить')

/* The stopped bot started again: seen when the person is back, without a press. */
usePolling(
  () => row.state === 'blocked' && !context.isVisit.value && !isOpen.value,
  () => row.refresh(),
)

function disconnect(): void {
  const end = row.disconnect
  if (!end) return
  ask({ title: 'Отключить Telegram?', text: row.without, yes: 'Отключить' }, () => run(end))
}
const words = computed(() => [checkFailure.value, failure.value, unopened.value, unasked.value].find(Boolean))
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      class="-m-2 rounded-xl p-2 transition-colors duration-700 motion-reduce:transition-none"
      :class="isLit && 'bg-primary/15'"
    >
      <Connection
        :row="row"
        :icon="icon"
      />
    </div>
    <p
      v-if="row.hint"
      class="text-sm text-pretty text-muted"
    >
      {{ row.hint }}
    </p>
    <TelegramBlocked
      v-if="row.state === 'blocked'"
      :bot="row.bot"
    />

    <div
      v-if="!context.isVisit.value"
      class="flex flex-wrap items-center gap-2"
    >
      <ProfileButton
        v-if="row.state === 'off'"
        :icon="SendIcon"
        label="Подключить"
        @click="open"
      />
      <ProfileButton
        v-else-if="row.state === 'blocked'"
        :to="`https://t.me/${row.bot}`"
        target="_blank"
        external
        :icon="SendIcon"
        label="Открыть Telegram"
      />
      <ProfileButton
        v-else-if="row.check"
        color="neutral"
        variant="outline"
        label="Проверить"
        :is-busy="isChecking"
        @click="check"
      />
      <ProfileButton
        v-if="row.state !== 'off' && row.disconnect"
        color="neutral"
        variant="ghost"
        label="Отключить"
        :is-busy="isRunning"
        @click="disconnect"
      />
    </div>
    <p
      v-if="result && !isOpen"
      class="text-sm"
      :class="result.isOk ? 'text-success' : 'text-warning'"
      role="status"
    >
      {{ result.text }}
    </p>
    <p
      v-if="words"
      class="text-sm text-error"
      role="alert"
    >
      {{ words }}
    </p>
    <component
      :is="Window"
      v-if="Window"
      v-model:open="isOpen"
      :row="row"
    />
    <component
      :is="Question"
      v-if="Question && asked"
      v-model:open="isAsked"
      :question="asked"
      @yes="yes"
    />
  </div>
</template>
