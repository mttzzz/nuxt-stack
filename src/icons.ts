/* The package's icons that Nuxt UI does not have (those come from `appConfig.ui.icons`), or that must not depend on what a project put
   there, are drawn here: the build's icon set scan does not read `node_modules`, and by name they would arrive from the network after the
   first frame or not render at all. Outlines are from lucide.

   A module goes into the first file of a page whole as soon as one of its icons is needed there: here are the icons of the first screen, the
   others live beside their part (`tables/icons.ts`, `voice/icons.ts`). */

import { type FunctionalComponent, h } from 'vue'

export const outline =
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

export const MoonIcon = outline('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z')
export const SunIcon = outline(
  'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
)
export const NoAnswerIcon = outline(
  'M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20',
)
export const SparklesIcon = outline(
  'M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0zM20 3v4m2-2h-4M4 17v2m1-1H3',
)
export const SayIcon = outline('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM12 7v2m0 4h.01')
export const PersonIcon = outline('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0')
export const ImageIcon = outline(
  'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0m12 6-3.09-3.09a2 2 0 0 0-2.82 0L6 21',
)
