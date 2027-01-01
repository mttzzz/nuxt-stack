<template>
  <UModal
    open
    title="Новая роль"
  >
    <template #content>
      <div class="p-5">
        <UInput aria-label="название" />
        <p class="h-96">Права роли</p>
        <UInput aria-label="последнее" />
        <p class="h-40">Их можно поменять потом</p>
        <UButton label="Создать роль" />
      </div>
    </template>
  </UModal>
</template>
