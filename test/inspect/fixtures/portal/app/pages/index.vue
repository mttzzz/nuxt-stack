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
  </UDashboardPanel>
</template>
