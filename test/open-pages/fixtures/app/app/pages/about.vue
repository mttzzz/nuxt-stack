<script setup lang="ts">
definePageMeta({ access: 'public' })
</script>

<template>
  <main>
    <h1>О программе</h1>
    <input
      name="email"
      value="support@example.com"
      readonly
    />
    <NuxtLink to="/auth/signin">Войти</NuxtLink>
  </main>
</template>
