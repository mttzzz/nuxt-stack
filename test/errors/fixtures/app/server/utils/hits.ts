export const hits: Record<string, number> = {}

export function count(key: string) {
  hits[key] = (hits[key] ?? 0) + 1
}
