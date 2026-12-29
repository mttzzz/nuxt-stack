<script setup lang="ts">
import { useRealtime, useRealtimeState, useUnread } from '@mttzzz/nuxt-stack/realtime/client'
import { type QueryKey, useQuery } from '@tanstack/vue-query'

import type { Topics } from '../../shared/topics'

const read =
  (name: string) =>
  ({ signal }: { signal: AbortSignal }) =>
    $fetch<{ version: number }>(`/api/read/${name}`, { signal })
const named = (name: string, live: string | (string | [string, string])[], every?: number) => ({
  queryKey: [name] as QueryKey,
  queryFn: read(name),
  meta: { live, ...(every !== undefined && { every }) },
})
/* `?rare`: the person's own row is read once a minute at most. */
const { rare, number } = useRoute().query
/* `?number`: it stands in the title. */
const claims = useQuery({
  ...named('claims', ['claims']),
  meta: { live: ['claims'], isSeenHidden: number !== undefined },
})
useQuery(named('user', [['users', '7']], rare === undefined ? undefined : 60))
useQuery(named('shifts', ['shifts']))
const unread = useUnread(useQuery({ ...named('notices', ['notice']), select: ({ version }) => version }))
useHead({ title: () => `(${unread.value ?? 0}) Заявки` })
useQuery(named('countries', 'changes with a release'))
const state = useRealtimeState()
const heard = ref<string[]>([])
useRealtime<Topics>({ shifts: ({ group }) => heard.value.push(group) })
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Заявки" /></template>
      <template #body>
        <p data-testid="state">{{ state.is }}</p>
        <p data-testid="version">{{ claims.data.value?.version }}</p>
        <p data-testid="heard">{{ heard.join() }}</p>
        <NuxtLink to="/item/17">Заявка</NuxtLink>
        <NuxtLink to="/other">Дальше</NuxtLink>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
