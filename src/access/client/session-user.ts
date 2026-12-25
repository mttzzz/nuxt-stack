/** The Better Auth client: typed by its structure, `/access` does not require the package itself. */
export interface SessionClient {
  $store: {
    atoms: Record<string, { get: () => unknown; set: (value: never) => void }>
    notify: (signal: '$sessionSignal') => void
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * One's own profile edit is visible immediately: the endpoint's response goes into the session store without waiting for `/get-session`.
 * Otherwise the page, and the form when reopened, would show the old values. `saved` is the user fields from the response; if they include
 * `id`, the store will not accept another user's record.
 *
 * The signal comes strictly after the write: it aborts a read started before the write, which would otherwise return the old values.
 */
export function updateSessionUser({ $store }: SessionClient, saved: object): void {
  const atom = $store.atoms.session
  const store = atom?.get()
  if (atom !== undefined && isObject(store) && isObject(store.data) && isObject(store.data.user)) {
    const { user } = store.data
    if (!('id' in saved) || saved.id === user.id) {
      const next: unknown = { ...store, data: { ...store.data, user: { ...user, ...saved } } }
      /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the client's store is `any`; same shape as what was read */
      atom.set(next as never)
    }
  }
  $store.notify('$sessionSignal')
}
