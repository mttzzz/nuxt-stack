<script setup lang="ts">
/* CONNECTING TELEGRAM: on a computer a code for the phone's camera, on a phone the button alone. The link is asked for when the window
   opens, not at a press: a tab opened after a wait is a popup to a browser. The window waits for «Запустить» and says by itself that the
   person is connected. */

import { useAppConfig } from 'nuxt/app'
import { encode } from 'uqr'
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'

import { UIcon, UModal, USkeleton } from '#components'

import { createFailureText } from '../errors/index.ts'
import ProfileButton from './button.vue'
import { useProfileContext } from './context.ts'
import { SendIcon } from './rows/icons.ts'
import TelegramBlocked from './telegram-blocked.vue'
import type { TelegramRow } from './types.ts'
import { useCheck, usePolling } from './use-telegram.ts'

const { row } = defineProps<{ row: TelegramRow }>()
const open = defineModel<boolean>('open', { required: true })

const context = useProfileContext()
const { icons } = useAppConfig().ui
/* A screen cannot be read by its own camera: a narrow one, or a phone held sideways. */
const isPhone = matchMedia('(max-width: 639px), (max-height: 499px) and (pointer: coarse)').matches
const POLL_MS = 3000
const INVITE_MS = 20_000
/* The clock of the device may be off: a link lives between a minute and an hour, whatever its date says. */
const LIFE_MS = { least: 60_000, most: 3_600_000 }

const failureText = createFailureText()
const invite = shallowRef<{ url: string; staleAt: number }>()
const inviteFailure = shallowRef<string>()
/* A window left open neither asks without end nor makes link after link: the first one that runs out stops both. */
const isStale = shallowRef(false)
let isAsking = false
let expiry: ReturnType<typeof setTimeout> | undefined

async function renew(): Promise<void> {
  clearTimeout(expiry)
  invite.value = undefined
  inviteFailure.value = undefined
  isStale.value = false
  if (isAsking) return
  isAsking = true
  /* A call that never settles would leave the window loading for good, however often it is opened. */
  let deadline: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    deadline = setTimeout(() => reject(new Error('Telegram не отвечает. Попробуйте ещё раз')), INVITE_MS)
  })
  try {
    const { url, expiresAt } = await Promise.race([row.invite(), late])
    const life = Math.min(LIFE_MS.most, Math.max(LIFE_MS.least, Date.parse(expiresAt) - Date.now()))
    invite.value = { url, staleAt: Date.now() + life }
    expiry = setTimeout(() => (isStale.value = true), life)
  } catch (error) {
    inviteFailure.value = failureText(error, { fallback: 'Не получилось получить ссылку', isWrite: true })
  } finally {
    clearTimeout(deadline)
    isAsking = false
  }
}
watch(
  () => open.value && row.state === 'off',
  (isWanted) => {
    if (isWanted) void renew()
    else clearTimeout(expiry)
  },
  { immediate: true },
)
onBeforeUnmount(() => clearTimeout(expiry))

usePolling(
  () => {
    if (!open.value) return false
    /* A timer of a hidden tab may be late: the date decides. */
    if (row.state === 'off' && invite.value && Date.now() >= invite.value.staleAt) isStale.value = true
    return row.state === 'blocked' || (row.state === 'off' && invite.value !== undefined && !isStale.value)
  },
  () => row.refresh(),
  POLL_MS,
)
watch(
  () => row.state,
  (now) => {
    if (open.value && now === 'on') context.light(row.id)
  },
)

const { result, failure: checkFailure, isRunning: isChecking, check } = useCheck(() => row)

const code = computed(() => {
  if (isPhone || !invite.value) return undefined
  const { data, size } = encode(invite.value.url, { ecc: 'M', border: 2 })
  const path = data.flatMap((line, y) => line.flatMap((isDark, x) => (isDark ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  return { size, path }
})
const connected = computed(() => (row.account === undefined ? 'Подключено' : `Подключено: ${row.account}`))
const title = computed(
  () =>
    ({ off: 'Подключить Telegram', on: 'Telegram подключён', blocked: 'Telegram не доставляет сообщения' })[row.state],
)
const steps = computed(() => [
  isPhone ? 'Нажмите «Открыть Telegram».' : 'Наведите камеру телефона на код.',
  'В чате с ботом нажмите «Запустить».',
  'Вернитесь сюда: окно само покажет, что подключено.',
])
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :description="`Сообщения портала придут в чат с ботом @${row.bot}`"
    :close="{ 'aria-label': 'Закрыть' }"
    :ui="{
      content: 'sm:max-w-xl',
      body: 'flex flex-col gap-4',
      footer: 'flex-wrap gap-2',
      close: 'max-sm:size-10 pointer-coarse:size-10',
    }"
  >
    <template #body>
      <!-- A live region has to stand before its words. -->
      <p
        class="sr-only"
        role="status"
      >
        {{ row.state === 'on' ? connected : '' }}
      </p>
      <template v-if="row.state === 'on'">
        <p class="flex items-center gap-2 text-sm font-semibold wrap-anywhere text-highlighted">
          <UIcon
            :name="icons.success"
            class="size-5 shrink-0 text-success"
          />
          {{ connected }}
        </p>
        <p
          v-if="result"
          class="text-sm"
          :class="result.isOk ? 'text-success' : 'text-warning'"
          role="status"
        >
          {{ result.text }}
        </p>
        <p
          v-if="checkFailure"
          class="text-sm text-error"
          role="alert"
        >
          {{ checkFailure }}
        </p>
      </template>
      <TelegramBlocked
        v-else-if="row.state === 'blocked'"
        :bot="row.bot"
      />
      <div
        v-else-if="isStale"
        class="flex flex-col items-start gap-3"
      >
        <p
          class="text-sm text-highlighted"
          role="status"
        >
          {{ isPhone ? 'Ссылка устарела' : 'Код устарел' }}
        </p>
        <ProfileButton
          :icon="icons.reload"
          :label="isPhone ? 'Получить новую' : 'Показать новый'"
          @click="renew"
        />
      </div>
      <div
        v-else-if="inviteFailure"
        class="flex flex-col items-start gap-3"
      >
        <p
          class="text-sm text-error"
          role="alert"
        >
          {{ inviteFailure }}
        </p>
        <ProfileButton
          :icon="icons.reload"
          label="Повторить"
          color="neutral"
          variant="outline"
          @click="renew"
        />
      </div>
      <template v-else>
        <div class="flex items-center gap-6">
          <template v-if="!isPhone">
            <svg
              v-if="code"
              :viewBox="`0 0 ${code.size} ${code.size}`"
              class="size-44 shrink-0 rounded-xl bg-white text-black ring ring-default"
              role="img"
              aria-label="QR-код: открывает бота в телефоне"
              shape-rendering="crispEdges"
            >
              <path
                :d="code.path"
                fill="currentColor"
              />
            </svg>
            <USkeleton
              v-else
              class="size-44 shrink-0 rounded-xl"
            />
          </template>
          <ol class="flex min-w-0 flex-col gap-3 text-sm text-default">
            <li
              v-for="(text, at) in steps"
              :key="text"
              class="flex items-start gap-3"
            >
              <span
                class="grid size-6 shrink-0 place-items-center rounded-full bg-elevated text-xs font-semibold text-highlighted tabular-nums"
                aria-hidden="true"
                >{{ at + 1 }}</span
              >
              <span class="pt-0.5">{{ text }}</span>
            </li>
          </ol>
        </div>
        <p
          class="flex items-center gap-2 text-sm text-muted"
          role="status"
        >
          <UIcon
            :name="icons.loading"
            class="size-4 shrink-0 animate-spin motion-reduce:animate-none"
          />
          Ждём, когда вы нажмёте «Запустить»
        </p>
      </template>
    </template>
    <!-- An expired or failed link has its one button in the body. -->
    <template
      v-if="row.state !== 'off' || !(isStale || inviteFailure)"
      #footer
    >
      <template v-if="row.state === 'on'">
        <ProfileButton
          v-if="row.check"
          color="neutral"
          variant="outline"
          label="Проверить"
          :is-busy="isChecking"
          @click="check"
        />
        <ProfileButton
          label="Готово"
          @click="open = false"
        />
      </template>
      <ProfileButton
        v-else-if="row.state === 'blocked'"
        :to="`https://t.me/${row.bot}`"
        target="_blank"
        external
        :icon="SendIcon"
        label="Открыть Telegram"
      />
      <ProfileButton
        v-else
        :to="invite?.url"
        target="_blank"
        external
        :icon="SendIcon"
        :label="isPhone ? 'Открыть Telegram' : 'Открыть Telegram на этом компьютере'"
        :disabled="!invite"
        :is-busy="!invite"
        :class="isPhone && 'w-full'"
      />
    </template>
  </UModal>
</template>
