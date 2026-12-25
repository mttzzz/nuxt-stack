<script setup lang="ts">
import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'
import { useNewVersion } from '@mttzzz/nuxt-stack/version'
import { ref, shallowRef } from 'vue'

const failureText = createFailureText()
const { delay = '0' } = Object.fromEntries(new URLSearchParams(location.search))
/* Where the files go: a person may change it without a reload, and the chosen files stay. */
const deal = ref('1')
const files = shallowRef<File[]>([])
const title = ref('акт')
const answer = ref('')
const percents = ref<number[]>([])
const cancel = shallowRef<AbortController>()
const update = shallowRef<() => boolean>()

useNewVersion({ notify: ({ reload }) => (update.value = reload) })

async function save() {
  cancel.value = new AbortController()
  answer.value = 'идёт'
  percents.value = []
  try {
    const saved = await uploadFiles(files.value, {
      ticket: (file) => $fetch(`/api/deals/${deal.value}/uploads`, { method: 'POST', body: file }),
      save: (keys) =>
        $fetch<string[]>(`/api/deals/${deal.value}/files`, {
          method: 'POST',
          body: { keys, title: title.value, delayMs: Number(delay) },
        }),
      onProgress: (percent) => percents.value.push(percent),
      signal: cancel.value.signal,
    })
    answer.value = `сохранено ${saved.join(', ')}`
  } catch (error) {
    answer.value = failureText(error, { fallback: 'не вышло' }) ?? 'отменено'
  }
}
</script>

<template>
  <input
    type="file"
    multiple
    @change="files = [...(($event.target as HTMLInputElement).files ?? [])]"
  />
  <input
    v-model="title"
    data-testid="title"
  />
  <input
    v-model="deal"
    data-testid="deal"
  />
  <button @click="save">Сохранить</button>
  <button @click="cancel?.abort()">Отмена</button>
  <button
    v-if="update"
    @click="answer = `обновить: ${update()}`"
  >
    Обновить
  </button>
  <output data-testid="answer">{{ answer }}</output>
  <output data-testid="percents">{{ percents.join(' ') }}</output>
</template>
