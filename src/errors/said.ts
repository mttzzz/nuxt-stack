/* Ошибки, о которых человеку уже сказали словами `createFailureText`: общая полоска (`/query/notice`) и `unavailable` из `watchSession` их
   не повторяют. Страница называет саму ошибку запроса, её разбор (`describeFailure`) или свою ошибку поверх неё, поэтому помним всё до первой
   причины. `watchSession` видит только ответ сервера — помним и его. */

const said = new WeakSet<object>()

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

export function rememberSaid(error: unknown): void {
  for (let named = error; isObject(named) && !said.has(named); named = Reflect.get(named, 'cause')) {
    said.add(named)
    const response: unknown = Reflect.get(named, 'response')
    if (isObject(response)) said.add(response)
  }
}

export const isSaid = (error: unknown): boolean => isObject(error) && said.has(error)
