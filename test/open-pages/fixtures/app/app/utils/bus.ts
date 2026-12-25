/* A bus of the portal itself, one for the whole process on the server. */
const listeners = new Set<() => void>()

export const busSize = (): number => listeners.size

export function useBus(listener: () => void): void {
  listeners.add(listener)
  onScopeDispose(() => listeners.delete(listener))
}
