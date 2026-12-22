export type Fields = Record<string, unknown>

/** Поля читать можно у любого объекта: ошибки приходят какими угодно. */
export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null
}
