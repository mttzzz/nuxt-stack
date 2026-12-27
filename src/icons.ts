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
export const SparklesIcon = outline(
  'M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0zM20 3v4m2-2h-4M4 17v2m1-1H3',
)
export const SayIcon = outline('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM12 7v2m0 4h.01')
export const PaperclipIcon = outline(
  'm16 6-8.41 8.59a2 2 0 0 0 2.82 2.82l8.42-8.58a4 4 0 1 0-5.66-5.66l-8.38 8.55a6 6 0 1 0 8.49 8.49l8.38-8.55',
)
export const ImageIcon = outline(
  'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0m12 6-3.09-3.09a2 2 0 0 0-2.82 0L6 21',
)
export const FileIcon = outline('M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zm-1 0v4a2 2 0 0 0 2 2h4')
export const MicIcon = outline('M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2m7 9v3')
export const TrashIcon = outline(
  'M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
)
export const PlayIcon = outline('m6 3 14 9-14 9V3z')
export const PauseIcon = outline('M7 4h2v16H7zm8 0h2v16h-2z')
export const DownloadIcon = outline('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5m-5 5V3')
export const VideoIcon = outline('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm4 5 7 4-7 4z')
export const AudioIcon = outline('M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0z')
export const ScreenIcon = outline(
  'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8m-4-4v4',
)
export const TagIcon = outline(
  'M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42zM7.5 7.5h.01',
)
export const SendIcon = outline(
  'M14.54 21.69a.5.5 0 0 0 .93-.03l6.5-19a.5.5 0 0 0-.63-.63l-19 6.5a.5.5 0 0 0-.03.93l7.93 3.18a2 2 0 0 1 1.11 1.11zM21.85 2.15 10.91 13.09',
)
export const ListIcon = outline('M3 6h.01M3 12h.01M3 18h.01M8 6h13M8 12h13M8 18h13')
export const HammerIcon = outline(
  'm15 12-8.37 8.37a1 1 0 1 1-3-3L12 9m6 6 4-4m-.5.5-1.91-1.91A2 2 0 0 1 19 8.17V7l-2.26-2.26a6 6 0 0 0-4.2-1.76L9 2.96l.92.82A6.18 6.18 0 0 1 12 8.4V10l2 2h1.17a2 2 0 0 1 1.42.59L18.5 14.5',
)
export const ReplyIcon = outline('m9 17-5-5 5-5m11 11v-2a4 4 0 0 0-4-4H4')
export const SearchIcon = outline('m21 21-4.34-4.34M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0')
export const PersonIcon = outline('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0')
