export type Fields = Record<string, unknown>

/** Fields can be read from any object: errors come in any shape. */
export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null
}
