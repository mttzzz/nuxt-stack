<script setup lang="ts">
const toast = useToast()
const isOpen = reactive({ modal: false, full: false, side: false, drawer: false })
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar>
      <template #footer>низ меню</template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar
          title="Шапка"
          data-testid="header"
        />
      </template>
      <template #body>
        <UButton
          label="Окно"
          @click="isOpen.modal = true"
        />
        <UButton
          label="Во весь экран"
          @click="isOpen.full = true"
        />
        <UButton
          label="Сбоку"
          @click="isOpen.side = true"
        />
        <UButton
          label="Шторка"
          @click="isOpen.drawer = true"
        />
        <UButton
          label="Уведомить"
          @click="toast.add({ title: 'Уведомление', duration: 0 })"
        />
        <p
          v-for="line in 60"
          :key="line"
        >
          строка {{ line }}
        </p>
      </template>
      <template #footer>
        <UInput aria-label="сообщение" />
      </template>
    </UDashboardPanel>
    <UModal
      v-model:open="isOpen.modal"
      title="Окно"
    >
      <template #body>
        <UInput aria-label="в окне" />
        <p
          v-for="line in 60"
          :key="line"
        >
          {{ line }}
        </p>
        <UInput aria-label="внизу окна" />
      </template>
    </UModal>
    <UModal
      v-model:open="isOpen.full"
      title="Во весь экран"
      fullscreen
    >
      <template #body><UInput aria-label="во весь экран" /></template>
      <template #footer><UButton label="Готово" /></template>
    </UModal>
    <USlideover
      v-model:open="isOpen.side"
      title="Сбоку"
    >
      <template #body><UInput aria-label="сбоку" /></template>
      <template #footer><UButton label="Готово" /></template>
    </USlideover>
    <UDrawer
      v-model:open="isOpen.drawer"
      title="Шторка"
    >
      <template #body>
        <p
          v-for="line in 60"
          :key="line"
        >
          {{ line }}
        </p>
      </template>
      <template #footer><UInput aria-label="в шторке" /></template>
    </UDrawer>
  </UDashboardGroup>
</template>
