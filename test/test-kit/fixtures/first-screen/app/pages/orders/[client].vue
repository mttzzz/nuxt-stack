<script setup lang="ts">
const { data } = useLazyFetch<{ id: number }[]>('/api/orders')

async function showChart() {
  Object.assign(globalThis, { chart: await import('weight:chart:30') })
}
</script>

<template>
  <main>
    <AppIcon />
    <button @click="showChart">График</button>
    <table>
      <tbody>
        <tr
          v-for="{ id } in data"
          :key="id"
        >
          <td>{{ $route.params.client }}, заказ {{ id }}</td>
        </tr>
      </tbody>
    </table>
  </main>
</template>
