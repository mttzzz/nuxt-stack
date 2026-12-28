<script setup lang="ts">
/* ANNOUNCEMENTS for those who launch them: the project keeps its route (behind the `announces` ability), header and title and puts this on
   the page. An entry is chosen, looked at as people will see it, and launched; launching another replaces the one running. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, shallowRef } from 'vue'

import { UAlert, UBadge, UButton, UEmpty, USkeleton } from '#components'

import { createFailureText, isOutage } from '../errors/index.ts'
import { SparklesIcon } from '../icons.ts'
import AnnouncementWindow from './announcement-window.vue'
import { launch, launchesKey, readLaunches, withdraw } from './data.ts'
import { dayWords, momentWords } from './dates.ts'
import PickEntry from './pick-entry.vue'
import type { NewsEntry, VoiceLaunch } from './types.ts'

const client = useQueryClient()
const failureText = createFailureText()
const launches = useQuery({
  queryKey: launchesKey,
  queryFn: ({ signal }) => readLaunches(signal),
  meta: { live: 'changed on this page alone' },
})

const refusal = computed(() => {
  const error = launches.error.value
  if (!error || isOutage(error)) return undefined
  return failureText(error, { isWrite: false, fallback: 'Не удалось загрузить объявления' })
})
const running = computed(() => launches.data.value?.find(({ status }) => status === 'active'))

const STATUS: Record<VoiceLaunch['status'], { label: string; color: 'success' | 'neutral'; class?: string }> = {
  active: { label: 'Показывается', color: 'success' },
  replaced: { label: 'Заменено', color: 'neutral' },
  withdrawn: { label: 'Снято', color: 'neutral' },
  expired: { label: 'Срок вышел', color: 'neutral' },
}
const titleOf = ({ entry, version }: VoiceLaunch): string => entry?.title ?? `Версия ${version}: в этой сборке её нет`

const picked = shallowRef<NewsEntry>()
const isPicking = shallowRef(false)
const isPreviewing = shallowRef(false)
const isConfirming = shallowRef(false)
const busy = shallowRef<'launch' | 'withdraw'>()
const failure = shallowRef<{ at: 'launch' | 'withdraw'; text: string | undefined }>()

function choose(entry: NewsEntry): void {
  picked.value = entry
  isConfirming.value = false
  failure.value = undefined
}

async function write(kind: 'launch' | 'withdraw', send: () => Promise<VoiceLaunch[]>, fallback: string): Promise<void> {
  busy.value = kind
  failure.value = undefined
  try {
    const list = await send()
    /* A read under way would bring the former list back. */
    await client.cancelQueries({ queryKey: launchesKey })
    client.setQueryData(launchesKey, list)
    if (kind === 'launch') picked.value = undefined
    isConfirming.value = false
  } catch (error) {
    failure.value = { at: kind, text: failureText(error, { fallback }) }
    /* A refusal means the list on the screen is behind: someone else has launched or withdrawn. */
    void client.invalidateQueries({ queryKey: launchesKey })
  } finally {
    busy.value = undefined
  }
}
const start = (entry: NewsEntry) => write('launch', () => launch(entry.version), 'Не удалось запустить')
const stop = (id: number) => write('withdraw', () => withdraw(id), 'Не удалось снять')
</script>

<template>
  <div
    class="flex max-w-3xl flex-col gap-8"
    data-voice-announcements
  >
    <section
      class="flex flex-col items-start gap-3"
      aria-labelledby="voice-new-announcement"
    >
      <h2
        id="voice-new-announcement"
        class="text-highlighted font-semibold"
      >
        Новое объявление
      </h2>
      <p class="text-muted text-sm">Каждый увидит выбранное обновление один раз, окном после открытия портала.</p>
      <div
        v-if="picked"
        class="border-default w-full rounded-lg border p-4"
        data-voice-picked
      >
        <p class="text-muted text-xs">{{ dayWords(picked.date) }}</p>
        <p class="text-highlighted mt-1 font-medium wrap-anywhere">{{ picked.title }}</p>
        <p class="text-muted mt-1 text-sm wrap-anywhere">{{ picked.line }}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton
            label="Посмотреть окно"
            color="neutral"
            variant="outline"
            @click="isPreviewing = true"
          />
          <UButton
            label="Выбрать другое"
            color="neutral"
            variant="ghost"
            @click="isPicking = true"
          />
          <UButton
            v-if="!isConfirming"
            label="Показать всем"
            class="sm:ms-auto"
            @click="isConfirming = true"
          />
        </div>
        <div
          v-if="isConfirming"
          class="bg-elevated/60 mt-3 flex flex-col gap-3 rounded-md p-3"
        >
          <p
            role="status"
            class="text-default text-sm"
          >
            Увидят все, кому доступно это обновление, когда откроют портал.<template v-if="running">
              «{{ titleOf(running) }}» перестанет показываться.</template
            >
          </p>
          <div class="flex flex-wrap justify-end gap-2">
            <UButton
              label="Отмена"
              color="neutral"
              variant="ghost"
              @click="isConfirming = false"
            />
            <UButton
              label="Да, показать всем"
              :loading="busy === 'launch'"
              :disabled="busy !== undefined"
              @click="start(picked)"
            />
          </div>
        </div>
        <p
          v-if="failure?.at === 'launch' && failure.text"
          role="alert"
          class="text-error not-dark:text-error-700 mt-2 text-sm"
        >
          {{ failure.text }}
        </p>
      </div>
      <UButton
        v-else
        :icon="SparklesIcon"
        label="Выбрать обновление"
        @click="isPicking = true"
      />
    </section>

    <section
      class="flex flex-col gap-3"
      aria-labelledby="voice-launches"
    >
      <h2
        id="voice-launches"
        class="text-highlighted font-semibold"
      >
        Запуски
      </h2>
      <p
        v-if="failure?.at === 'withdraw' && failure.text"
        role="alert"
        class="text-error not-dark:text-error-700 text-sm"
      >
        {{ failure.text }}
      </p>
      <UAlert
        v-if="refusal"
        color="error"
        variant="subtle"
        :title="refusal"
        :actions="[
          { label: 'Повторить', color: 'neutral', variant: 'outline', onClick: () => void launches.refetch() },
        ]"
      />
      <template v-if="!launches.data.value">
        <USkeleton
          v-if="!refusal"
          class="h-24 w-full"
          aria-busy="true"
          aria-label="Загружаем объявления"
        />
      </template>
      <UEmpty
        v-else-if="!launches.data.value.length"
        variant="naked"
        :icon="SparklesIcon"
        title="Объявлений ещё не было"
      />
      <ul
        v-else
        class="border-default divide-default divide-y rounded-lg border"
      >
        <li
          v-for="one in launches.data.value"
          :key="one.id"
          class="flex flex-wrap items-center gap-x-3 gap-y-2 p-3"
          :data-voice-launch="one.id"
        >
          <div class="min-w-0 flex-1 basis-56">
            <p class="text-highlighted text-sm font-medium wrap-anywhere">{{ titleOf(one) }}</p>
            <p class="text-muted mt-1 text-xs">
              {{ momentWords(one.startedAt) }} · видели: {{ one.shown }}
              <template v-if="one.status === 'active'"> · до {{ momentWords(one.expiresAt) }}</template>
            </p>
          </div>
          <UBadge
            :label="STATUS[one.status].label"
            :color="STATUS[one.status].color"
            variant="subtle"
          />
          <UButton
            v-if="one.status === 'active'"
            label="Снять"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="busy === 'withdraw'"
            :disabled="busy !== undefined"
            @click="stop(one.id)"
          />
        </li>
      </ul>
    </section>

    <PickEntry
      v-model:open="isPicking"
      title="Что объявить"
      description="Обновление из ленты «Что нового»"
      @pick="choose"
    />
    <AnnouncementWindow
      v-if="picked"
      v-model:open="isPreviewing"
      :entry="picked"
    />
  </div>
</template>
