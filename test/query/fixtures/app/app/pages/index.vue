<script setup lang="ts">
/* A page that does not read the read error; `?own` — reports it itself, `?described` — also reports its
   breakdown, `?known` — announced that it will report it, `?menu` — a read next to it succeeded,
   `?quiet` — and it is unimportant, `?wrapped` — the project wraps the request error in its own,
   `?counter` — an unimportant counter that mounted later also needs the same read, `?menu=asks` — the read
   next to it calls the server, `?fresh` — does not trust what was read earlier and waits for a new response,
   `?polled` — reads by a clock of its own. */
import { createFailureText, describeFailure } from '@mttzzz/nuxt-stack/errors'
import { useQuery } from '@tanstack/vue-query'

const route = useRoute()
const failureText = createFailureText()
const read = (signal: AbortSignal) => $fetch<string[]>('/api/orders', { signal })
const { data, error, isFetchedAfterMount } = useQuery({
  queryKey: ['orders'],
  queryFn: ({ signal }) =>
    'wrapped' in route.query
      ? read(signal).catch((cause: unknown) => {
          throw Object.assign(new Error('своя'), describeFailure(cause))
        })
      : read(signal),
  refetchOnMount: 'fresh' in route.query ? 'always' : undefined,
  refetchInterval: 'polled' in route.query && 15_000,
  meta: { ownFailure: 'known' in route.query },
})
if ('counter' in route.query) {
  useQuery({ queryKey: ['orders'], queryFn: ({ signal }) => read(signal), meta: { ownFailure: true } })
}
useQuery({
  queryKey: ['menu'],
  queryFn: () => (route.query.menu === 'asks' ? $fetch<string[]>('/api/orders?menu') : ['Заказы']),
  enabled: 'menu' in route.query,
  meta: { ownFailure: 'quiet' in route.query },
})
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar
          title="Заказы"
          data-testid="header"
        >
          <template #right>
            <NuxtLink to="/other">Дальше</NuxtLink>
          </template>
        </UDashboardNavbar>
      </template>
      <template #body>
        <p v-if="'own' in route.query && error">
          {{
            failureText('described' in route.query ? describeFailure(error) : error, {
              fallback: 'Заказы не загрузились',
            })
          }}
        </p>
        <p v-else-if="'fresh' in route.query && !isFetchedAfterMount">Ждём свежих</p>
        <p v-else-if="!data?.length">Заказы не найдены</p>
        <template v-else>
          <p
            v-for="order in data"
            :key="order"
          >
            {{ order }}
          </p>
        </template>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
