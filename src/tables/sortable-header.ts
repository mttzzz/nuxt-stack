/* ЗАГОЛОВОК КОЛОНКИ С СОРТИРОВКОЙ для `UTable`: по возрастанию → по убыванию → порядок, с которым список открывается. */

import { type Component, h, type VNode } from 'vue'

import { UButton } from '#components'

import { SortAscendingIcon, SortDescendingIcon, SortIcon } from '../icons.ts'
import type { ListAddress } from './address.ts'

/* `h(UButton, …)` роняет проверку типов проекта: «union type that is too complex» (TS2590). */
const SortButton: Component = UButton

const ORDERS = {
  asc: { icon: SortAscendingIcon, words: ', по возрастанию' },
  desc: { icon: SortDescendingIcon, words: ', по убыванию' },
}

/**
 * `header` колонки. `label` — слово или имя значка (`i-lucide-user`); у значка назовите колонку в `name`: это услышит тот, кто экрана не
 * видит.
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
      /* `flex`, а не заводской `inline-flex`: колонку прижимают вправо отступом кнопки (`[&>button]:ms-auto`). */
      class: sorted ? 'flex' : 'flex text-highlighted hover:text-primary/75',
      color: sorted ? 'primary' : 'neutral',
      variant: 'link',
      size: 'xs',
      /* Шрифт и поля — ячейки заголовка, какими бы их ни задал проект. */
      style: { padding: 0, font: 'inherit' },
      icon: sorted?.icon ?? SortIcon,
      ...(isIcon ? { trailingIcon: label } : { label }),
      /* У неотсортированной колонки со словом имя — само слово: лишние слова мешали бы найти её по имени. */
      'aria-label': sorted || isIcon ? `${spoken}${sorted?.words ?? ''}` : undefined,
      onClick: () => address.toggleSort(field),
    })
  }
}
