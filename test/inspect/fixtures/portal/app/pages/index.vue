<!-- Breakage: the new version notification covers the button at the bottom. -->
<template>
  <UDashboardPanel>
    <template #header><UDashboardNavbar title="Главная" /></template>
    <template #body>
      <p>Доброе утро! Новых заказов нет.</p>
      <NuxtLink
        to="/orders"
        class="underline"
      >
        Все заказы
      </NuxtLink>
    </template>
    <template #footer>
      <div class="p-4">
        <UButton
          block
          label="Написать в поддержку"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
