<script setup lang="ts">
/* Страница, которая ошибку чтения не читает; `?own` — говорит о ней сама, `?described` — и говорит о её разборе, `?known` — предупредила,
   что скажет, `?menu` — рядом есть чтение, которое удалось, `?quiet` — и оно неважное, `?wrapped` — ошибку запроса проект оборачивает своей,
   `?counter` — то же чтение нужно ещё и неважному счётчику, который смонтировался позже, `?menu=asks` — чтение рядом ходит на сервер. */
import { createFailureText, describeFailure } from '@mttzzz/nuxt-stack/errors'
import { useQuery } from '@tanstack/vue-query'

const route = useRoute()
const failureText = createFailureText()
const read = () => $fetch<string[]>('/api/orders')
const { data, error } = useQuery({
  queryKey: ['orders'],
  queryFn: () =>
    'wrapped' in route.query
      ? read().catch((cause: unknown) => {
          throw Object.assign(new Error('своя'), describeFailure(cause))
        })
      : read(),
  meta: { ownFailure: 'known' in route.query },
})
if ('counter' in route.query) useQuery({ queryKey: ['orders'], queryFn: read, meta: { ownFailure: true } })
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
        <p v-else-if="!data?.length">Заказы не найдены</p>
        <p
          v-for="order in data"
          :key="order"
        >
          {{ order }}
        </p>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
