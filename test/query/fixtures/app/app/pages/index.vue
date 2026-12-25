<script setup lang="ts">
/* Страница, которая ошибку чтения не читает; `?own` — говорит о ней сама, `?known` — предупредила, что скажет. */
import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { useQuery } from '@tanstack/vue-query'

const route = useRoute()
const failureText = createFailureText()
const { data, error } = useQuery({
  queryKey: ['orders'],
  queryFn: () => $fetch<string[]>('/api/orders'),
  meta: { ownFailure: 'known' in route.query },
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
        <p v-if="'own' in route.query && error">{{ failureText(error, { fallback: 'Заказы не загрузились' }) }}</p>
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
