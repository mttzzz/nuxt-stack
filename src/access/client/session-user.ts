/** Клиент Better Auth: тип — по устройству, самого пакета `/access` не просит. */
export interface SessionClient {
  $store: {
    atoms: Record<string, { get: () => unknown; set: (value: never) => void }>
    notify: (signal: '$sessionSignal') => void
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * Своя правка профиля видна сразу: ответ ручки ложится в стор сессии, не дожидаясь `/get-session`. Иначе страница и форма, открытая снова,
 * показали бы прежнее. `saved` — поля пользователя из ответа; если в них есть `id`, чужой записи стор не примет.
 *
 * Сигнал — строго после записи: он обрывает чтение, начатое до неё, а то вернуло бы прежние значения.
 */
export function updateSessionUser({ $store }: SessionClient, saved: object): void {
  const atom = $store.atoms.session
  const store = atom?.get()
  if (atom !== undefined && isObject(store) && isObject(store.data) && isObject(store.data.user)) {
    const { user } = store.data
    if (!('id' in saved) || saved.id === user.id) {
      const next: unknown = { ...store, data: { ...store.data, user: { ...user, ...saved } } }
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- у клиента стор — `any`; форма та же, что прочитали */
      atom.set(next as never)
    }
  }
  $store.notify('$sessionSignal')
}
