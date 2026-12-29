/* SORTABLE COLUMN HEADER for `UTable`: ascending → descending → the order the list opens with. */

import { type Component, h, type VNode } from 'vue'

import { UButton } from '#components'

import { say } from '../words/tables/index.ts'
import type { ListAddress } from './address.ts'
import { SortAscendingIcon, SortDescendingIcon, SortIcon } from './icons.ts'

/* `h(UButton, …)` breaks the project's type check: «union type that is too complex» (TS2590). */
const SortButton: Component = UButton

const ORDERS = {
  asc: { icon: SortAscendingIcon, words: () => say.ascending },
  desc: { icon: SortDescendingIcon, words: () => say.descending },
}

/**
 * The column's `header`. `label` is a word or an icon name (`i-lucide-user`); for an icon, name
 * the column in `name`: that is what someone who cannot see the screen will hear.
 */
export function createSortableHeader(
  address: Pick<ListAddress, 'sortBy' | 'sortOrder' | 'toggleSort'>,
  field: string,
  label: string,
  name?: string,
): () => VNode {
  const isIcon = label.startsWith('i-')
  const spoken = name ?? (isIcon ? field : label)
  return () => {
    const sorted = address.sortBy.value === field ? ORDERS[address.sortOrder.value] : undefined
    return h(SortButton, {
      /* `flex`, not the stock `inline-flex`: a column is pushed to the right with the button's margin (`[&>button]:ms-auto`). */
      class: sorted ? 'flex' : 'flex text-highlighted hover:text-primary/75',
      color: sorted ? 'primary' : 'neutral',
      variant: 'link',
      size: 'xs',
      /* Font and padding are those of the header cell, whatever the project sets them to. */
      style: { padding: 0, font: 'inherit' },
      icon: sorted?.icon ?? SortIcon,
      ...(isIcon ? { trailingIcon: label } : { label }),
      /* For an unsorted column with a word, the name is the word itself: extra words would get in the way of finding it by name. */
      'aria-label': sorted || isIcon ? `${spoken}${sorted?.words() ?? ''}` : undefined,
      onClick: () => address.toggleSort(field),
    })
  }
}
