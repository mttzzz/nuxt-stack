<script setup lang="ts">
/* Who speaks and who does not. */
const isFolded = ref(false)
const isOpen = ref(false)
const isLate = ref(false)
const isOn = ref(true)
const view = ref('table')
const country = ref('Минск')
const count = ref(7)
const rows = ref([1, 2, 3])
/* What a test changes without touching the page. */
onMounted(() => Object.assign(globalThis, { page: { isFolded, rows } }))
</script>

<template>
  <main class="grid w-full max-w-4xl gap-6 p-10">
    <div class="flex items-center gap-4">
      <UButton
        icon="i-lucide-check"
        aria-label="Удалить заявку"
        data-testid="plain"
      />
      <UButton
        :icon="isFolded ? 'i-lucide-x' : 'i-lucide-check'"
        :aria-label="isFolded ? 'Развернуть' : 'Свернуть'"
        data-testid="fold"
      />
      <UButton
        icon="i-lucide-x"
        aria-label="Отправить: сначала заполните поля"
        disabled
        data-testid="off"
      />
      <UTooltip text="Своя подсказка">
        <UButton
          icon="i-lucide-check"
          aria-label="Кнопка со своей"
          data-testid="own"
        />
      </UTooltip>
      <UButton
        icon="i-lucide-check"
        label="Сохранить"
        aria-label="Сохранить заявку"
        data-testid="words"
      />
      <UButton
        icon="i-lucide-check"
        label="Фильтры заявок"
        :ui="{ label: 'sr-only' }"
        data-testid="unseen"
      />
      <UButton
        icon="i-lucide-check"
        aria-label="Уведомления, новых: 3"
        data-testid="count"
      >
        3
      </UButton>
      <UButton
        icon="i-lucide-x"
        aria-label="Молчит по просьбе"
        data-hint=""
        data-testid="hushed"
      />
      <span data-hint="">
        <UButton
          icon="i-lucide-x"
          aria-label="Молчит вместе с соседями"
          data-testid="hushed-around"
        />
      </span>
      <button
        title="Подсказка браузера"
        aria-label="С подсказкой браузера"
        data-testid="title"
      >
        <UIcon name="i-lucide-x" />
      </button>
      <UButton
        icon="i-lucide-check"
        aria-label="Открыть отчёт по всем складам за прошлый месяц вместе с теми заявками, которые ещё никто не взял в работу"
        data-testid="long"
      />
      <NuxtLink
        to="/table"
        data-testid="link"
      >
        Склад
        <UIcon
          name="i-lucide-check"
          role="img"
          aria-label="Есть ошибки"
          data-testid="mark"
        />
      </NuxtLink>
      <a
        href="/table"
        aria-label="На главную"
        data-testid="logo"
      >
        <svg
          width="40"
          height="20"
          role="img"
          aria-label="Логотип"
        >
          <rect
            width="40"
            height="20"
          />
        </svg>
      </a>
    </div>

    <div class="flex items-center gap-4">
      <span data-testid="person">
        <span
          role="img"
          aria-label="Анна Ким"
          class="inline-block size-6 rounded-full bg-accented"
          data-testid="avatar"
        />
        Анна Ким
      </span>
      <USwitch
        v-model="isOn"
        aria-label="Присылать письма"
        data-testid="switch"
      />
      <UCheckbox
        v-model="isOn"
        aria-label="Выбрать строку"
        data-testid="checkbox"
      />
      <UToggleGroup
        v-model="view"
        type="single"
        :items="[
          { value: 'table', icon: 'i-lucide-check', 'aria-label': 'Таблицей' },
          { value: 'cards', icon: 'i-lucide-x', 'aria-label': 'Карточками' },
        ]"
        data-testid="toggle"
      />
      <UInputMenu
        v-model="country"
        :items="['Минск', 'Брест']"
        data-testid="menu-field"
      />
      <UInputNumber
        v-model="count"
        data-testid="number"
      />
      <div class="relative h-20 w-60 border border-default">
        <a
          href="/table"
          aria-label="Вся карточка"
          class="absolute inset-0"
          data-testid="cover"
        />
      </div>
      <UButton
        aria-label="Открыть снимок"
        color="neutral"
        variant="outline"
        data-testid="picture"
      >
        <svg
          width="120"
          height="100"
        >
          <circle
            cx="60"
            cy="50"
            r="40"
          />
        </svg>
      </UButton>
    </div>

    <div class="flex items-center gap-4">
      <div
        class="flex h-40 w-96 items-start gap-3 bg-elevated p-3"
        data-hint="Занято с 10 до 12"
        data-testid="block"
      >
        <span data-testid="block-words">Анна</span>
        <UButton
          icon="i-lucide-x"
          aria-label="Убрать встречу"
          data-testid="block-button"
        />
        <UButton
          icon="i-lucide-x"
          aria-label="Молчит в блоке"
          data-hint=""
          data-testid="block-hushed"
        />
      </div>
      <span
        class="w-24 truncate"
        data-hint="Название, которое не поместилось"
        data-testid="cut"
        >Название, которое не поместилось</span
      >
      <span
        data-hint="Поместилось"
        data-testid="fits"
        >Поместилось</span
      >
      <UDropdownMenu :items="[{ label: 'Открыть' }, { label: 'Удалить' }]">
        <UButton
          icon="i-lucide-check"
          aria-label="Действия"
          data-testid="menu"
        />
      </UDropdownMenu>
      <UPopover>
        <UButton
          label="Список"
          data-testid="list"
        />
        <template #content>
          <div class="flex gap-4 p-4">
            <UButton
              icon="i-lucide-check"
              aria-label="Закрепить"
              data-testid="in-list"
            />
            <UTooltip text="Своя в списке">
              <UButton
                icon="i-lucide-check"
                aria-label="Кнопка в списке"
                data-testid="own-in-list"
              />
            </UTooltip>
          </div>
        </template>
      </UPopover>
      <UButton
        label="Окно"
        data-testid="window"
        @click="isOpen = true"
      />
      <UButton
        label="Новое окно"
        data-testid="late-window"
        @click="isLate = true"
      />
    </div>

    <div
      class="h-24 overflow-auto"
      data-testid="rows"
    >
      <div
        v-for="row in rows"
        :key="row"
        class="flex h-16 items-center gap-4"
      >
        Строка {{ row }}
        <UButton
          icon="i-lucide-x"
          :aria-label="`Убрать строку ${row}`"
          :data-testid="`row-${row}`"
        />
      </div>
    </div>

    <UModal
      v-model:open="isOpen"
      title="Окно поверх"
    >
      <template #body>
        <UButton
          icon="i-lucide-check"
          aria-label="Кнопка окна"
          data-testid="in-window"
        />
      </template>
    </UModal>
    <!-- Not on the page before it is needed: its place in the document comes after that of the hints. -->
    <UModal
      v-if="isLate"
      default-open
      title="Новое окно"
    />
  </main>
</template>
