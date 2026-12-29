<template>
  <main>
    <nav>
      <NuxtLink
        v-for="page of pages"
        :key="page"
        :to="page"
      >
        {{ page }}
      </NuxtLink>
    </nav>
    <NuxtPage />
  </main>
</template>

<script setup lang="ts">
const pages = [
  '/',
  '/claims',
  '/claims/1',
  '/overview',
  '/partners',
  '/paid',
  '/tasks',
  '/teams',
  '/drafts',
  '/people',
  '/rights',
  '/offices/north',
  '/offices/south',
  '/offices/west',
  '/offices/wrong',
  '/remarks/north',
  '/remarks/wrong',
  '/days/december',
  '/days/march',
  '/days/mixed',
  '/looks',
  '/lists/named',
  '/lists/silent',
  '/lists/forgetful',
]
</script>
