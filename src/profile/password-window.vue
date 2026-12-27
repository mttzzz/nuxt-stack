<script setup lang="ts">
/* A NEW PASSWORD: the present one and the next, shown on demand instead of asked twice. */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef, watch } from 'vue'

import { UFormField, UInput, UModal } from '#components'

import { plural } from '../voice/amounts.ts'
import ProfileButton from './button.vue'
import { useProfileContext } from './context.ts'
import type { PasswordRow } from './types.ts'
import { useWrite } from './use-write.ts'

const { row } = defineProps<{ row: PasswordRow }>()
const open = defineModel<boolean>('open', { required: true })

const { icons } = useAppConfig().ui
const { email } = useProfileContext()
const present = shallowRef('')
const next = shallowRef('')
const isPresentShown = shallowRef(false)
const isNextShown = shallowRef(false)
const short = shallowRef<string>()
/* What to say of the link once it is sent. */
const sent = shallowRef<string>()
/* What was sent from a window since closed moves nothing in the one opened after it. */
let session = 0
const { run, failure, isRunning, forget } = useWrite(
  () => row,
  'Не получилось сменить пароль',
  () => (open.value ? session : undefined),
)
const {
  run: ask,
  failure: forgotFailure,
  isRunning: isAsking,
  forget: forgetForgot,
} = useWrite(undefined, 'Не получилось отправить ссылку')

/* Nothing typed stays for the next time. */
watch(
  open,
  (isOpen) => {
    if (!isOpen) return
    session += 1
    present.value = next.value = ''
    isPresentShown.value = isNextShown.value = false
    short.value = sent.value = undefined
    forget()
    forgetForgot()
  },
  { immediate: true },
)

const minimum = computed(() =>
  row.min === undefined ? undefined : `${row.min} ${plural(row.min, ['знака', 'знаков', 'знаков'])}`,
)

async function submit(): Promise<void> {
  if (present.value === '' || next.value === '') return
  short.value = row.min !== undefined && next.value.length < row.min ? `Нужно не меньше ${minimum.value}` : undefined
  if (short.value !== undefined) return
  const mine = session
  if ((await run(() => row.save(present.value, next.value))) && mine === session) open.value = false
}
async function forgot(): Promise<void> {
  const send = row.forgot
  if (!send) return
  const mine = session
  let words: unknown
  const isDone = await ask(async () => {
    words = await send()
  })
  if (isDone && mine === session) sent.value = typeof words === 'string' ? words : 'Отправили ссылку на почту'
}

const FIELD = 'max-sm:min-h-10 max-sm:text-base pointer-coarse:min-h-10 pointer-coarse:text-base'
</script>

<template>
  <UModal
    v-model:open="open"
    title="Сменить пароль"
    :description="row.hint"
    :close="{ 'aria-label': 'Закрыть' }"
    :ui="{ content: 'sm:max-w-md', close: 'max-sm:size-10 pointer-coarse:size-10' }"
  >
    <template #body>
      <form
        class="flex flex-col gap-3"
        novalidate
        @submit.prevent="submit"
      >
        <!-- A password manager learns from it whose password changes. -->
        <input
          v-if="email"
          type="text"
          name="username"
          autocomplete="username"
          :value="email"
          readonly
          hidden
        />
        <UFormField label="Пароль сейчас">
          <UInput
            v-model="present"
            :type="isPresentShown ? 'text' : 'password'"
            autocomplete="current-password"
            autocapitalize="none"
            spellcheck="false"
            autofocus
            size="lg"
            class="w-full"
            :ui="{ base: FIELD, trailing: 'pe-0.5' }"
          >
            <template #trailing>
              <ProfileButton
                size="sm"
                color="neutral"
                variant="ghost"
                :icon="isPresentShown ? icons.eyeOff : icons.eye"
                aria-label="Показать нынешний пароль"
                :aria-pressed="isPresentShown"
                @click="isPresentShown = !isPresentShown"
              />
            </template>
          </UInput>
        </UFormField>
        <UFormField
          label="Новый пароль"
          :help="minimum && `Не меньше ${minimum}`"
          :error="short"
        >
          <UInput
            v-model="next"
            :type="isNextShown ? 'text' : 'password'"
            autocomplete="new-password"
            autocapitalize="none"
            spellcheck="false"
            size="lg"
            class="w-full"
            :ui="{ base: FIELD, trailing: 'pe-0.5' }"
          >
            <template #trailing>
              <ProfileButton
                size="sm"
                color="neutral"
                variant="ghost"
                :icon="isNextShown ? icons.eyeOff : icons.eye"
                aria-label="Показать новый пароль"
                :aria-pressed="isNextShown"
                @click="isNextShown = !isNextShown"
              />
            </template>
          </UInput>
        </UFormField>
        <p
          v-if="failure ?? forgotFailure"
          class="text-sm text-error"
          role="alert"
        >
          {{ failure ?? forgotFailure }}
        </p>
        <p
          class="text-sm text-success"
          :class="!sent && 'sr-only'"
          role="status"
        >
          {{ sent }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <ProfileButton
            type="submit"
            label="Сменить пароль"
            :disabled="present === '' || next === ''"
            :is-busy="isRunning"
          />
          <ProfileButton
            color="neutral"
            variant="ghost"
            label="Отмена"
            @click="open = false"
          />
          <ProfileButton
            v-if="row.forgot && !sent"
            color="neutral"
            variant="link"
            label="Забыли? Пришлём ссылку"
            class="ms-auto"
            :is-busy="isAsking"
            @click="forgot"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
