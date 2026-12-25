<script setup lang="ts">
const COLORS = ['success', 'warning', 'error'] as const
</script>

<template>
  <main class="bg-default">
    <section
      v-for="theme in ['', 'light', 'dark', 'own']"
      :key="theme"
      :class="theme"
      :data-testid="theme || 'page'"
    >
      <template
        v-for="color in COLORS"
        :key="color"
      >
        <UBadge
          :color="color"
          variant="subtle"
          label="слово"
        />
        <UBadge
          :color="color"
          label="слово"
        />
      </template>
    </section>
  </main>
</template>
