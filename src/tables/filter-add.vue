<script setup lang="ts">
/* КНОПКА «ДОБАВИТЬ ФИЛЬТР»: список с поиском по разделам и переключатель памяти фильтров. */

import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { UButton, UListbox, UPopover, USwitch, UTooltip } from '#components'

import { AddFilterIcon, FilterIcon } from '../icons.ts'
import type { FilterDefinition } from './filters.ts'
import { keepHighlight } from './keep-highlight.ts'
import type { Filters } from './use-filters.ts'

const { filters } = defineProps<{ filters: Filters }>()
const emit = defineEmits<{ add: [key: string] }>()

const { icons } = useAppConfig().ui
const KINDS: Record<FilterDefinition['type'], string> = {
  select: 'список',
  'date-range': 'период',
  'number-range': 'диапазон',
  number: 'число',
  text: 'текст',
  boolean: 'да или нет',
}
const REMEMBER =
  'Выбранные фильтры и их значения сохраняются в браузере и восстанавливаются, когда вы откроете страницу снова.'

const groups = computed(() => {
  const byCategory = new Map<string, object[]>()
  for (const { key, label, icon = FilterIcon, category = '', type } of filters.availableFilters.value) {
    const group = byCategory.get(category) ?? (category === '' ? [] : [{ type: 'label', label: category }])
    group.push({ key, label, icon, kind: KINDS[type] })
    byCategory.set(category, group)
  }
  return [...byCategory.values()]
})

const isOpen = ref(false)
const search = ref('')
const button = useTemplateRef<{ $el: HTMLElement }>('button')
const panel = useTemplateRef<HTMLElement>('panel')
const onLeave = keepHighlight(panel, search)

/* Выбранный ждёт, пока список уйдёт с экрана. `closeAutoFocus` Reka отдаёт, когда содержимое уже снято, — тогда появляется чип и
   открывает свой редактор. Раньше срока он закрылся бы сам: возврат фокуса на кнопку для него — щелчок мимо. */
let chosen: string | undefined
function choose(key: string): void {
  chosen = key
  isOpen.value = false
}

function onCloseAutoFocus(event: Event): void {
  /* Reka зовёт обработчик дважды за одно закрытие: после первого раза событие уже отменено. */
  if (event.defaultPrevented) return
  const key = chosen
  if (key !== undefined) {
    chosen = undefined
    event.preventDefault()
    emit('add', key)
    return
  }
  /* Reka не возвращает фокус после щелчка мимо и после Esc, если до него щёлкнули по кнопке, пока окно уезжало. Ушедший в другое место
     не отнимаем. Рамка — только тому, кто закрыл клавишей: WebKit, видевший раньше Esc, показал бы её и подсказку после щелчка мышью. */
  const active = document.activeElement
  const isNowhere = active === document.body
  if (isNowhere || (event.target as Node).contains(active)) button.value?.$el.focus({ focusVisible: !isNowhere })
}
const content = { onCloseAutoFocus }

watch(isOpen, (open) => {
  if (!open) return
  chosen = undefined
  search.value = ''
  /* Открыли, пока прежнее окно ещё уезжало: оно то же самое, и фокус в поиск сам не вернётся. */
  void nextTick(() => panel.value?.querySelector('input')?.focus())
})
</script>

<template>
  <UPopover
    v-model:open="isOpen"
    :content="content"
  >
    <UTooltip
      text="Добавить фильтр"
      :disabled="isOpen"
      ignore-non-keyboard-focus
    >
      <UButton
        ref="button"
        class="tool"
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="AddFilterIcon"
        aria-label="Добавить фильтр"
        data-testid="mega-filter-add"
      />
    </UTooltip>

    <template #content>
      <div
        ref="panel"
        class="add"
      >
        <UListbox
          v-model:search-term="search"
          size="sm"
          value-key="key"
          autofocus
          aria-label="Фильтры"
          :items="groups"
          :model-value="null"
          :filter="{ placeholder: 'Найти фильтр...', icon: icons.search }"
          :filter-fields="['label', 'key']"
          @leave="onLeave"
          @update:model-value="choose"
        >
          <template #item-label="{ item }">
            <span :data-testid="`mega-filter-option-${item.key}`">{{ item.label }}</span>
          </template>
          <template #item-trailing="{ item }">
            <span class="kind">{{ item.kind }}</span>
          </template>
          <template #empty>
            {{ filters.availableFilters.value.length === 0 ? 'Все фильтры активны' : 'Ничего не найдено' }}
          </template>
        </UListbox>
        <div class="remember">
          <UTooltip
            :text="REMEMBER"
            :delay-duration="300"
          >
            <USwitch
              class="switch"
              size="xs"
              label="Запоминать фильтры"
              :aria-description="REMEMBER"
              :model-value="filters.persistEnabled.value"
              @update:model-value="filters.togglePersist"
            />
          </UTooltip>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<style scoped>
.add {
  width: 18rem;
  max-width: calc(100vw - 1rem);
}

/* Рамка — у окна, а не у списка внутри него. */
.add > :deep([data-slot='root']) {
  border-radius: 0;
  box-shadow: none;
  outline: none;
}

.add :deep([data-slot='content']) {
  max-height: min(24rem, calc(var(--reka-popover-content-available-height, 100vh) - 6rem));
}

.kind {
  color: var(--ui-text-dimmed);
}

.remember {
  padding: 0.625rem;
  border-top: 1px solid var(--ui-border);
}

.add :deep(.switch) {
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 0.5rem;
}

.add :deep(.switch [data-slot='wrapper']) {
  margin: 0;
}

.add :deep(.switch [data-slot='label']) {
  color: var(--ui-text-muted);
  font-size: 0.75rem;
}
</style>
