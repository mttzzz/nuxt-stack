/* Ошибки, о которых человеку уже сказали словами `createFailureText`: общая полоска (`/query/notice`) их не повторяет. Страница называет
   и саму ошибку запроса, и её разбор (`describeFailure`), поэтому помним то, что назвали, вместе с причиной. */

const said = new WeakSet<object>()

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

export function rememberSaid(...errors: readonly unknown[]): void {
  for (const error of errors) if (isObject(error)) said.add(error)
}

export const isSaid = (error: unknown): boolean => isObject(error) && said.has(error)
