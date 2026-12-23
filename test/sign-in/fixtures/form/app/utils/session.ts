import { shallowRef } from 'vue'

export const session = shallowRef<{
  data: { session: { id: string }; user: { id: string } } | null
  error: null
  isPending: boolean
  isRefetching: boolean
  refetch: () => Promise<void>
}>({ data: null, error: null, isPending: false, isRefetching: false, refetch: async () => {} })

export function signedIn(): void {
  session.value = { ...session.value, data: { session: { id: 's1' }, user: { id: 'u1' } } }
}
