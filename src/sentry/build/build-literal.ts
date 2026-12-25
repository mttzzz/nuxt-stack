/** A value as a JS literal for a build module: JSON would lose RegExp and `undefined`. */
export function serializeBuildLiteral(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => serializeBuildLiteral(item)).join(',')}]`
  if (value instanceof RegExp) return value.toString()
  return JSON.stringify(value) ?? 'undefined'
}
