<script setup lang="ts">
definePageMeta({ access: 'public' })
</script>

<template>
  <main class="about">
    <h1>О портале</h1>
    <OrderPrice />
    <a href="/price.pdf">Прайс</a>
    <a href="/api/orders.csv">Выгрузка</a>
    <img
      src="/logo.svg"
      alt=""
    />
  </main>
</template>

<style>
.about {
  color: rgb(1, 2, 3);
}
</style>
