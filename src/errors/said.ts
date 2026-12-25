/* Errors the user has already been told about in the words of `createFailureText`: the shared strip
   (`/query/notice`) and `unavailable` from `watchSession` do not repeat them. A page names the request error
   itself, its parsed form (`describeFailure`) or its own error on top of it, so we remember everything down
   to the first cause. `watchSession` sees only the server response, so we remember that too. */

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
