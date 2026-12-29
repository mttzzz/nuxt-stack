<script setup lang="ts">
import { type Live, useItem } from '@mttzzz/nuxt-stack/realtime/client'
import { useQuery } from '@tanstack/vue-query'

const read = (name: string, live: Live) =>
  useQuery({
    queryKey: [name],
    queryFn: ({ signal }) => $fetch(`/api/read/${name}`, { signal }),
    meta: { live },
  })
const december = ['2026-12-01', '2026-12-31'] as const
read('december', [{ table: 'tasks', days: december }])
read('january', [{ table: 'tasks', days: ['2027-01-01', '2027-01-31'] }])
read('north', [{ table: 'tasks', of: 'group/north', days: december }])
read('wrong', [{ table: 'tasks', days: ['1 декабря', '31 декабря'] }])
read('any', ['tasks'])
useItem('tasks/7')
</script>

<template>
  <h1>Дни</h1>
</template>
