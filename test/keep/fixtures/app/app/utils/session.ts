import { shallowRef } from 'vue'

interface Data {
  session: { id: string; impersonatedBy?: string }
  user: { id: string }
}
export const session = shallowRef<{
  data: Data | null
  error: null
  isPending: boolean
  isRefetching: boolean
  refetch: () => Promise<void>
}>({ data: null, error: null, isPending: true, isRefetching: false, refetch: async () => {} })

/** `localStorage.who`: who is signed in, `by` in front of it for an «enter as» visit, nothing for nobody. */
export function readSession(): void {
  const who = localStorage.getItem('who') ?? ''
  const id = who.replace('by ', '')
  const data = id === '' ? null : { session: { id: 's', ...(who !== id && { impersonatedBy: 'admin' }) }, user: { id } }
  session.value = { ...session.value, data, isPending: false }
}
