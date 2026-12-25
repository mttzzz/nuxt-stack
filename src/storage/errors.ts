/** Storage failure: `name` is the S3 code (`AccessDenied`, `NoSuchBucket`…), `status` is the response
 *  status. If the body came not from S3 but from a proxy in front of it, `name` is the operation name
 *  and the message is the start of the body. */
export class StorageError extends Error {
  readonly status: number

  constructor(status: number, body: string, operation: string) {
    super(xmlTag(body, 'Message') ?? (body.slice(0, 500) || `${operation}: статус ${String(status)}`))
    this.name = xmlTag(body, 'Code') ?? operation
    this.status = status
  }
}

/** The object exceeds the read limit. This is an answer about the object itself, not a storage failure:
 *  it is not retried and reaches the caller as is. */
export class StorageObjectTooLargeError extends Error {
  override readonly name = 'StorageObjectTooLargeError'

  constructor(key: string, maxBytes: number) {
    super(`объект ${key} больше допустимого размера: ${String(maxBytes)} байт`)
  }
}

function xmlTag(xml: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>\\s*(?<value>[^<]*?)\\s*</${tag}>`, 'u').exec(xml)?.groups?.value || undefined
}
