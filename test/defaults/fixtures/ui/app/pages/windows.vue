<script setup lang="ts">
/* Windows whose head and foot take several lines over a long body. `?side`: from the side of the screen. */
const route = useRoute()
const title =
  'A title of the window that is much longer than one line of it and goes on for a second and for a third one'
</script>

<template>
  <USlideover
    v-if="route.query.side !== undefined"
    open
    :title="title"
    description="A line under the title"
    :ui="{ footer: 'items-start' }"
  >
    <template #body>
      <p
        v-for="line in 60"
        :key="line"
      >
        {{ line }}
      </p>
    </template>
    <template #footer>{{ title }}, {{ title }}</template>
  </USlideover>
  <UModal
    v-else
    open
    :title="title"
    description="A line under the title"
  >
    <template #body>
      <p
        v-for="line in 60"
        :key="line"
      >
        {{ line }}
      </p>
    </template>
    <template #footer>{{ title }}, {{ title }}</template>
  </UModal>
</template>
