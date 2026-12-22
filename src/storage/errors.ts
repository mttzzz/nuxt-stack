/** Отказ хранилища: `name` — код S3 (`AccessDenied`, `NoSuchBucket`…), `status` — статус ответа. Если тело ответил не S3, а
 *  прокси перед ним, `name` — имя операции, а текст — начало тела. */
export class StorageError extends Error {
  readonly status: number

  constructor(status: number, body: string, operation: string) {
    super(xmlTag(body, 'Message') ?? (body.slice(0, 500) || `${operation}: статус ${String(status)}`))
    this.name = xmlTag(body, 'Code') ?? operation
    this.status = status
  }
}

/** Объект больше потолка чтения. Это ответ про сам объект, а не сбой хранилища: не повторяется и доходит до вызывающего как есть. */
export class StorageObjectTooLargeError extends Error {
  override readonly name = 'StorageObjectTooLargeError'

  constructor(key: string, maxBytes: number) {
    super(`объект ${key} больше допустимого размера: ${String(maxBytes)} байт`)
  }
}

function xmlTag(xml: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>\\s*(?<value>[^<]*?)\\s*</${tag}>`, 'u').exec(xml)?.groups?.value || undefined
}
