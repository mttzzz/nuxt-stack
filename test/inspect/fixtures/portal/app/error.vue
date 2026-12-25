<template>
  <main class="p-6">
    <h1 class="text-xl font-semibold">Страница не найдена</h1>
    <UButton
      class="mt-4"
      label="На главную"
      @click="clearError({ redirect: '/' })"
    />
  </main>
</template>
