/* Ошибки, о которых человеку уже сказали словами `createFailureText`: общая полоска (`/query/notice`) их не повторяет. */

const said = new WeakSet<object>()

export function rememberSaid(error: unknown): void {
  if (typeof error === 'object' && error !== null) said.add(error)
}

export const isSaid = (error: unknown): boolean => typeof error === 'object' && error !== null && said.has(error)
