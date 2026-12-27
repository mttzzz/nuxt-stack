<script setup lang="ts">
import ProfileBoard from '@mttzzz/nuxt-stack/profile/board'
import { devicesRow } from '@mttzzz/nuxt-stack/profile/devices'
import type { ProfilePerson, ProfileSection } from '@mttzzz/nuxt-stack/profile/types'
import { useTelegramRow } from '@mttzzz/nuxt-stack/telegram/client'

import { signOut } from '~/utils/auth'

const { data: me } = await useFetch('/api/me')

/* A write ends after the portal has read its data again: the board shows the new value. `$fetch` throws when that read fails, and what was
   there stays. */
async function reread() {
  me.value = await $fetch('/api/me')
}
async function save(body: Record<string, unknown>) {
  await $fetch('/api/me', { method: 'PATCH', body })
  await reread()
}

const { data: list } = await useFetch('/api/profile/sessions')
async function relist() {
  list.value = await $fetch('/api/profile/sessions')
}
const devices = computed(() =>
  devicesRow({
    sessions: list.value ?? [],
    end: async (id) => {
      await $fetch(`/api/profile/sessions/${id}`, { method: 'DELETE' })
      await relist()
    },
    endOthers: async () => {
      await $fetch('/api/profile/sessions', { method: 'DELETE' })
      await relist()
    },
  }),
)

const telegram = useTelegramRow({ label: 'Telegram', without: 'Сообщения будут приходить на почту' })

const person = computed<ProfilePerson>(() => ({
  name: me.value!.name,
  email: me.value!.email,
  image: me.value!.image,
  hasPhotoEdit: true,
  onPhoto: () => reread(),
  words: ['Administrator'],
  naming: { fields: [{ id: 'name', label: 'Имя', value: me.value!.name }], save: ({ name }) => save({ name }) },
  facts: [
    {
      id: 'phone',
      kind: 'text',
      label: 'Телефон',
      type: 'tel',
      value: me.value!.phone,
      empty: 'Не указан',
      save: (phone) => save({ phone }),
    },
  ],
}))

const account = shallowRef<string>()
const company = computed(() => me.value!.accounts.find(({ id }) => id === account.value) ?? me.value!.accounts[0])

const sections = computed<ProfileSection[]>(() => [
  {
    id: 'notify',
    title: 'Уведомления',
    icon: 'i-lucide-bell',
    rows: [
      {
        id: 'reports',
        kind: 'switch',
        label: 'Отчёты на почту',
        quick: true,
        on: me.value!.hasReports,
        save: (hasReports) => save({ hasReports }),
      },
      { id: 'journal', kind: 'link', label: 'Что мы присылали', to: '/notices' },
      ...(telegram.value ? [telegram.value] : []),
    ],
  },
  { id: 'devices', title: 'Где вы вошли', icon: 'i-lucide-monitor-smartphone', rows: [devices.value] },
  {
    id: 'company',
    title: 'Компания',
    icon: 'i-lucide-building-2',
    ofAccount: true,
    rows: company.value
      ? [
          {
            id: 'title',
            kind: 'text',
            label: 'Название',
            value: company.value.title,
            save: async (title) => {
              await $fetch(`/api/accounts/${company.value!.id}`, { method: 'PATCH', body: { title } })
              await reread()
            },
          },
        ]
      : [],
  },
])
</script>

<template>
  <ProfileBoard
    v-model:account="account"
    :person="person"
    :sections="sections"
    :accounts="me!.accounts.map(({ id, name }) => ({ id, label: name }))"
    chat
    :exit="() => signOut()"
  />
</template>
