<script setup lang="ts">
/* A phone header, tabs and steps that do not fit, a warning. */
const LONG = 'Заявка на подтверждение соответствия партии насосного оборудования'
const tabs = [
  'Основное',
  'Документы и вложения',
  'История изменений',
  'Согласование',
  'Платежи и счета',
  'Переписка с клиентом',
].map((label, index) => ({ label, value: String(index), icon: 'i-lucide-folder' }))
const steps = [
  'Принят в работу',
  'Согласование заявки',
  'Обработка в органе',
  'Работа с аудитором',
  'Подготовка к аудиту',
  'Выдача',
].map((title) => ({ title }))
</script>

<template>
  <UDashboardGroup>
    <UDashboardPanel :ui="{ body: 'gap-4' }">
      <template #header>
        <UDashboardNavbar
          :title="LONG"
          data-testid="plain"
        >
          <template #right>
            <UButton
              icon="i-lucide-plus"
              label="Создать"
            />
            <UButton icon="i-lucide-user-plus">Добавить пользователя</UButton>
            <UButton
              icon="i-lucide-search"
              size="lg"
              class="rounded-full"
              aria-label="Поиск"
            />
          </template>
        </UDashboardNavbar>
        <!-- What cannot be taken back. -->
        <UDashboardNavbar
          title="Заказ"
          data-testid="important"
        >
          <template #right>
            <UButton
              icon="i-lucide-trash-2"
              label="Удалить"
              color="error"
              variant="soft"
            />
            <UButton
              icon="i-lucide-check"
              label="Записать"
              type="submit"
            />
          </template>
        </UDashboardNavbar>
        <!-- As a page wrapper writes it: the title in its own span and a count beside it. -->
        <UDashboardNavbar data-testid="wrapper">
          <template #title>
            <span>{{ LONG }} {{ LONG }}</span>
            <UBadge label="12" />
          </template>
          <template #right>
            <UButton label="Отмена" />
            <UButton
              icon="i-lucide-save"
              label="Сохранить"
              data-worded
            />
            <UBadge
              icon="i-lucide-circle"
              label="Активен"
            />
          </template>
        </UDashboardNavbar>
        <!-- A title of the project's own markup. -->
        <UDashboardNavbar data-testid="custom">
          <template #title>
            <div class="flex min-w-0 items-center gap-3">
              <h1 class="text-lg font-semibold">{{ LONG }}</h1>
              <UBadge label="Черновик" />
            </div>
          </template>
        </UDashboardNavbar>
        <!-- The project keeps its titles to two lines. -->
        <UDashboardNavbar
          :title="LONG + ' ' + LONG"
          :ui="{ title: 'max-sm:line-clamp-2' }"
          data-testid="two-lines"
        />
      </template>
      <template #body>
        <UTabs
          :items="tabs"
          default-value="5"
          :content="false"
          data-testid="pill"
        />
        <UTabs
          :items="tabs"
          default-value="5"
          variant="link"
          :content="false"
          data-testid="link"
        />
        <!-- The project took the line under the tabs away: a toolbar around them has its own. -->
        <UTabs
          v-for="none in ['border-0', 'border-b-0', 'border-none', 'border-b']"
          :key="none"
          :items="tabs"
          variant="link"
          :content="false"
          :ui="{ list: none }"
          :data-testid="none"
        />
        <UStepper
          :items="steps"
          :default-value="4"
          data-testid="steps"
        />
        <UAlert
          color="warning"
          variant="soft"
          icon="i-lucide-triangle-alert"
          title="Добор не двигается"
          description="Сбросьте и запустите заново"
          data-testid="warning"
        />
        <!-- A strip the project recoloured. -->
        <UAlert
          color="warning"
          variant="soft"
          icon="i-lucide-user"
          title="Другой человек за компьютером"
          :ui="{ root: 'text-neutral-900' }"
          data-testid="recoloured"
        />
        <UAlert
          color="warning"
          variant="soft"
          icon="i-lucide-bell"
          title="Значок своим цветом"
          :ui="{ icon: 'text-neutral-900' }"
          data-testid="own-icon"
        />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
