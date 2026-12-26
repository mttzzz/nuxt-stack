/* The package's icons that Nuxt UI does not have (those come from `appConfig.ui.icons`), or that must not depend on what a project put
   there, are drawn here: the build's icon set scan does not read `node_modules`, and by name they would arrive from the network after the
   first frame or not render at all. Outlines are from lucide. */

import { type FunctionalComponent, h } from 'vue'

const outline =
  (d: string): FunctionalComponent =>
  () =>
    h(
      'svg',
      {
        viewBox: '0 0 24 24',
        /* The Nuxt UI component's class sets the size; this is for when there is none. */
        width: '1em',
        height: '1em',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      },
      [h('path', { d })],
    )

export const AddFilterIcon = outline('M2 5h20M6 12h12m-9 7h6')
export const MoonIcon = outline('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z')
export const SunIcon = outline(
  'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
)
export const NoAnswerIcon = outline(
  'M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20',
)
export const EmptyListIcon = outline(
  'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
)
export const RetryIcon = outline('M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5')
export const FilterIcon = outline('M22 3H2l8 9.46V19l4 2v-8.54z')
export const SortIcon = outline('m21 16-4 4-4-4m4 4V4M3 8l4-4 4 4M7 4v16')
export const SortAscendingIcon = outline('m3 8 4-4 4 4M7 4v16m4-8h4m-4 4h7m-7 4h10')
export const SortDescendingIcon = outline('m3 16 4 4 4-4m-4 4V4m4 0h10M11 8h7m-7 4h4')
