/** Значение как литерал JS для модуля сборки: JSON потерял бы RegExp и `undefined`. */
export function serializeBuildLiteral(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => serializeBuildLiteral(item)).join(',')}]`
  if (value instanceof RegExp) return value.toString()
  return JSON.stringify(value) ?? 'undefined'
}
