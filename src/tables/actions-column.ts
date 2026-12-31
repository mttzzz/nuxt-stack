/* Not in `columns.ts`: that one needs `@nuxt/ui`, `/tables` does not. */

/**
 * The last column of `DataTable`, for `buttons` icon buttons side by side: 32 px each under a mouse, 40 px under a finger, with a gap between
 * them. The buttons stand in the cell itself, without a box around them. `{ ...actionsColumn(2), header: 'Действия' }` gives it a header.
 */
export const actionsColumn = (
  buttons: number,
): { id: 'actions'; header: string; meta: { width: string; class: { td: string } } } => ({
  id: 'actions',
  header: '',
  meta: {
    /* The padding of the cell is 0.5rem on each side, the gap 0.25rem. */
    width: `calc(${buttons} * var(--row-button, 2rem) + ${1 + (buttons - 1) * 0.25}rem)`,
    /* Its styles are in `data-table.vue`. */
    class: { td: 'nuxt-stack-row-buttons' },
  },
})
