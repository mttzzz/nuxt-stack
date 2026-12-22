/* Конверт Sentry: строка заголовка, затем пары «заголовок части, часть». Часть занимает ровно `length` байт, а без `length` — до перевода
   строки. Работа на байтах: во вложении бывает что угодно, и пройти оно обязано без изменений. */

const LF = 0x0a

function lineEnd(bytes: Buffer, from: number): number {
  const end = bytes.indexOf(LF, from)
  return end === -1 ? bytes.length : end
}

function parseObject(bytes: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    return typeof value === 'object' && value !== null ? { ...value } : undefined
  } catch {
    return undefined
  }
}

/** Вписывает поля пользователя в события конверта. Всё остальное, в том числе неразобранное, уходит байт в байт. */
export function withUser(envelope: Buffer, user: Record<string, string>): Buffer<ArrayBuffer> {
  const parts: Buffer[] = []
  let copied = 0
  let position = lineEnd(envelope, 0) + 1
  while (position < envelope.length) {
    const headerEnd = lineEnd(envelope, position)
    const header = parseObject(envelope.subarray(position, headerEnd))
    const start = headerEnd + 1
    /* Отрицательная длина из чужого конверта увела бы разбор назад, в вечный цикл. */
    const length = typeof header?.length === 'number' && header.length >= 0 ? header.length : undefined
    const end = length === undefined ? lineEnd(envelope, start) : start + length
    const event = header?.type === 'event' ? parseObject(envelope.subarray(start, end)) : undefined
    if (event !== undefined) {
      const payload = Buffer.from(JSON.stringify({ ...event, user: { ...Object(event.user), ...user } }))
      const itemHeader = length === undefined ? header : { ...header, length: payload.length }
      parts.push(envelope.subarray(copied, position), Buffer.from(`${JSON.stringify(itemHeader)}\n`), payload)
      copied = end
    }
    position = envelope[end] === LF ? end + 1 : end
  }
  return Buffer.concat([...parts, envelope.subarray(copied)])
}
