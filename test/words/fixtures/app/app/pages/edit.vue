<script setup lang="ts">
import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'
import { byRank, definePeoplePolicy } from '@mttzzz/nuxt-stack/people'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'
import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'
import { fileRule } from '@mttzzz/nuxt-stack/uploads/rules'

const row = shallowRef({ id: 1, phone: '100', updatedAt: '2026-01-01T00:00:01Z' })
const form = useEditForm({ record: () => row.value, fields: (item) => ({ phone: item?.phone ?? '' }) })
const failure = shallowRef<unknown>()
const keep = (work: Promise<unknown>) =>
  work.catch((error: unknown) => {
    failure.value = error
  })

const people = definePeoplePolicy({ outranks: byRank(['user', 'admin']) })
const me = { user: { id: '1', role: 'user' }, session: { id: 's', impersonatedBy: undefined } }

const photo = fileRule({ maxMb: 1, formats: ['PNG', 'PDF'] })
onMounted(() => {
  Object.assign(window, {
    colleague(phone: string) {
      row.value = { ...row.value, phone, updatedAt: '2026-01-01T00:00:59Z' }
    },
    upload: () =>
      keep(
        uploadFiles([new File(['x'], 'a.png', { type: 'image/png' })], {
          ticket: async () => ({ key: 'k', uploadUrl: `${location.origin}/storage`, headers: {} }),
          save: async () => {},
        }),
      ),
    refuse: (what: string) => keep($fetch(`/api/refuse?what=${what}`, { method: 'POST' })),
  })
})
</script>

<template>
  <main class="p-4">
    <SidebarTop />
    <UInput
      v-model="form.state.phone"
      aria-label="Phone"
    />
    <EditDispute
      :form="form"
      name="phone"
      text
    />
    <UButton
      label="Save"
      @click="keep(form.save(async () => {}))"
    />
    <p data-testid="failure">{{ failure ? failureText(failure, { fallback: 'Not saved' }) : '' }}</p>
    <p data-testid="people">
      {{ people.refusal(me, { id: '2', role: 'admin' }, 'rename') }}|{{ people.refusal(me, me.user, 'ban') }}
    </p>
    <p data-testid="file">
      {{ photo.check({ name: 'a.txt', size: 1, type: 'text/plain' }) }}|{{
        photo.check({ name: 'b.png', size: 2 ** 21, type: 'image/png' })
      }}
    </p>
  </main>
</template>
