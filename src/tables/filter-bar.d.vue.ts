/* Declaration of `filter-bar.vue`: a project's type check does not parse third-party `.vue` files. The props are written there too, because
   the Vue runtime builds them from that; test/tables/filter-bar-types.test.ts checks that the two records match. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

import type { PresetAs } from './preset-value.ts'
import type { Filters } from './use-filters.ts'

export type { PresetAs } from './preset-value.ts'

export interface FilterBarProps {
  /** What `useFilters` returned. */
  filters: Filters
  /**
   * What a ready-made period button writes. `'token'` (default): a token, `datePreset=today` in the query:
   * the server computes the days on every request. `'days'`: the first and last day in the browser's
   * time zone, for a server that does not know tokens.
   */
  presetAs?: PresetAs
  /** Whose days `presetAs="days"` counts, `America/Detroit`; by default those of the browser. With tokens the server names the zone. */
  zone?: string | undefined
  /** `false`: no «Добавить фильтр» button and no «Запоминать фильтры» switch: filters are added by the project's own popup. */
  canAdd?: boolean
}

declare const FilterBar: new () => {
  $props: FilterBarProps & VNodeProps & AllowedComponentProps & ComponentCustomProps
}
export default FilterBar
