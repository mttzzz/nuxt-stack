/* Объявление `filter-bar.vue`: чужих `.vue` проверка типов проекта не разбирает. Пропсы записаны и там — рантайм Vue строит по ним; что
   записи совпадают, сверяет test/tables/filter-bar-types.test.ts. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { PresetAs } from './preset-value.ts'
import type { Filters } from './use-filters.ts'

export type { PresetAs } from './preset-value.ts'

export interface FilterBarProps {
  /** То, что вернул `useFilters`. */
  filters: Filters
  /**
   * Что пишет кнопка готового периода. `'token'` (по умолчанию) — токен, в запросе `datePreset=today`: дни считает сервер на каждом запросе.
   * `'days'` — первый и последний день в часовой зоне браузера, для сервера, который токенов не знает.
   */
  presetAs?: PresetAs
  /** `false` — без кнопки «Добавить фильтр» и переключателя «Запоминать фильтры»: фильтры добавляет своё окно проекта. */
  canAdd?: boolean
}

declare const FilterBar: new () => {
  $props: FilterBarProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
}
export default FilterBar
