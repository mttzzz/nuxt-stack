<script setup lang="ts">
/* A popover with a field, its button in the middle of an upright phone: under it lie the keys. */
</script>

<template>
  <div class="pt-88 text-center">
    <UPopover>
      <UButton label="Добавить" />
      <template #content>
        <div class="flex h-40 w-60 flex-col justify-between p-3">
          <UInput
            aria-label="название"
            autofocus
          />
          <UButton label="Создать" />
        </div>
      </template>
    </UPopover>
  </div>
</template>
