/* axe-core computes CONTRAST AND NAMES: our own dialog-name rule missed `aria-label` on a button that `aria-labelledby` points to. */

import type axe from 'axe-core'

import type { Finding } from './api.ts'
import { findingOn, isForeign, isTransparent, labelOf, spotOf, styleOf } from './boxes.ts'

declare global {
  interface Window {
    axe?: typeof axe
  }
}

/** An axe rule and how to tell a person about it. */
const RULES: Record<string, string> = {
  'button-name': 'кнопка без имени',
  'link-name': 'ссылка без имени',
  label: 'поле без имени',
  'select-name': 'список без имени',
  'aria-input-field-name': 'поле без имени',
  'aria-dialog-name': 'окно без имени',
  'image-alt': 'картинка без описания',
  'nested-interactive': 'кнопка внутри кнопки',
  'duplicate-id-aria': 'один id у двух элементов',
  'meta-viewport': 'страницу нельзя увеличить',
}

interface Contrast {
  fgColor: string
  bgColor: string
  contrastRatio: number
  expectedContrastRatio: string
}

/* `overflow` on `body` and `html` goes to the window and clips nothing, but axe treats everything inside a zero-height
   `overflow: hidden` as hidden. `body` is exactly like that under a shell on `fixed inset-0`, and every open Nuxt UI dialog
   locks it: axe would be silent inside dialogs. */
async function withOpenPage<T>(work: () => Promise<T>): Promise<T> {
  const roots = [document.documentElement, document.body].map(({ style }) => ({
    style,
    overflow: style.getPropertyValue('overflow'),
    priority: style.getPropertyPriority('overflow'),
  }))
  for (const { style } of roots) style.setProperty('overflow', 'visible', 'important')
  try {
    return await work()
  } finally {
    for (const { style, overflow, priority } of roots) style.setProperty('overflow', overflow, priority)
  }
}

const elementOf = ({ target }: axe.NodeResult): Element =>
  document.querySelector(String(target.at(-1))) ?? document.body

/* Text of the very colour of its background axe leaves undecided. Of all it leaves undecided only this is certain, unless the text is
   transparent on purpose. */
const isSameColour = (node: axe.NodeResult): boolean =>
  node.any[0]?.data?.messageKey === 'equalRatio' && !isTransparent(styleOf(elementOf(node)).color)

export async function axeFindings(inside?: string): Promise<Finding[]> {
  const { axe: engine } = window
  const root = inside === undefined ? document : [...document.querySelectorAll(inside)].at(-1)
  if (!engine || !root) return []
  const { violations, incomplete } = await withOpenPage(() =>
    engine.run(root, {
      runOnly: { type: 'rule', values: ['color-contrast', ...Object.keys(RULES)] },
      resultTypes: ['violations', 'incomplete'],
    }),
  )
  const certain = incomplete
    .filter(({ id }) => id === 'color-contrast')
    .map(({ id, nodes }) => ({ id, nodes: nodes.filter(isSameColour) }))
  return [...violations, ...certain].flatMap(({ id, nodes }) =>
    nodes.flatMap((node) => {
      const element = elementOf(node)
      if (isForeign(element)) return []
      const contrast: Contrast | undefined = id === 'color-contrast' ? node.any[0]?.data : undefined
      if (contrast === undefined) return findingOn(RULES[id] ?? 'контраст', element, '')
      /* The cause of low contrast is a pair of colors: a hundred lines of gray on white are one fix. */
      const { fgColor, bgColor, contrastRatio, expectedContrastRatio } = contrast
      return {
        rule: contrastRatio < 2 ? 'не прочесть' : 'контраст',
        kind: `${fgColor} на ${bgColor}`,
        isShared: true,
        where: `${fgColor} на ${bgColor}, например ${labelOf(element)}`,
        what: `${contrastRatio} при норме ${expectedContrastRatio}`,
        spot: spotOf(element),
      }
    }),
  )
}
