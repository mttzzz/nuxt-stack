<script setup lang="ts">
import { type Live, useItem } from '@mttzzz/nuxt-stack/realtime/client'
import { useQuery } from '@tanstack/vue-query'

const read = (name: string, live: Live) =>
  useQuery({
    queryKey: [name],
    queryFn: ({ signal }) => $fetch(`/api/read/${name}`, { signal }),
    meta: { live },
  })
read('north', [
  { table: 'tasks', of: 'group/north' },
  { table: 'shifts', of: 'group/north' },
])
read('south', [
  { table: 'tasks', of: 'group/south' },
  { table: 'shifts', of: 'group/south' },
])
read('both', [{ table: 'tasks', of: ['group/north', 'group/south'] }])
/* A circle the person is not in. */
read('lost', [{ table: 'tasks', of: 'group/elsewhere' }])
read('any', ['tasks', 'shifts'])
useItem('tasks/7')
</script>

<template>
  <h1>Места</h1>
</template>
