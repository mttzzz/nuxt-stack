<script setup lang="ts">
/* A low window: cards in the body of a panel, and one with a list of its own. */
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel>
      <template #body>
        <UAlert
          title="Договор не подписан"
          data-testid="alert"
        />
        <UCard data-testid="card">
          <div class="flex h-80 flex-col justify-between">
            <UInput aria-label="имя" />
            <UButton label="Создать" />
          </div>
        </UCard>
        <UCard
          data-testid="list"
          :ui="{ root: 'flex flex-col', body: 'overflow-y-auto' }"
        >
          <p
            v-for="line in 40"
            :key="line"
          >
            Строка {{ line }}
          </p>
        </UCard>
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
