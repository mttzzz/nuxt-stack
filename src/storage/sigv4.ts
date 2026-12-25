import type { Buffer } from 'node:buffer'
import { createHash, createHmac } from 'node:crypto'

import type { Credentials } from './credentials.ts'

/* SigV4 by hand: Bun.S3Client does not set Cache-Control, does not copy an object onto itself and does not
   lock the upload's size, type and ACL with the signature. A canonicalization error shows only as a 403
   from the storage, so signatures are checked against AWS reference ones. */

/* The SigV4 limit is 7 days. */
const MAX_EXPIRES_SECONDS = 604_800

export type Method = 'GET' | 'PUT' | 'HEAD' | 'DELETE'

interface RequestToSign {
  method: Method
  key: string
  headers?: Record<string, string>
}

/** Object path by SigV4 rules: `encodeURIComponent` leaves `!'()*` raw, while the storage encodes them when verifying. */
export function encodeKey(key: string): string {
  return key.split('/').map(encode).join('/')
}

/** A request signed in the header. The body hash is required: over http, S3 storages reject an unsigned body. */
export function signRequest(
  credentials: Credentials,
  request: RequestToSign & { query?: Record<string, string>; body?: Uint8Array },
): { url: string; headers: Record<string, string> } {
  const { origin, host, path } = locate(credentials, request.key)
  const time = timestamp()
  const payloadHash = sha256(request.body ?? '')
  const headers = canonicalHeaders({
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': time,
    ...request.headers,
  })
  const query = canonicalQuery(request.query ?? {})
  const signature = sign(credentials, time, [request.method, path, query, headers.lines, headers.names, payloadHash])
  return {
    url: `${origin}${path}${query === '' ? '' : `?${query}`}`,
    headers: {
      ...headers.values,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${credentials.key}/${scope(credentials, time)}, ` +
        `SignedHeaders=${headers.names}, Signature=${signature}`,
    },
  }
}

/** A signed URL. `headers` are locked by the signature: the client must send exactly these, or the storage answers 403. The lifetime is
 *  whole seconds up to 7 days, otherwise TypeError: the storage will not accept such a URL. */
export function presignRequest(
  credentials: Credentials,
  request: RequestToSign & { expiresIn: number; query?: Record<string, string> },
): string {
  const { expiresIn } = request
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_EXPIRES_SECONDS) {
    throw new TypeError(
      `срок подписанной ссылки — целые секунды от 1 до ${String(MAX_EXPIRES_SECONDS)}, получено ${String(expiresIn)}`,
    )
  }
  const { origin, host, path } = locate(credentials, request.key)
  const time = timestamp()
  const headers = canonicalHeaders({ host, ...request.headers })
  const query = canonicalQuery({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.key}/${scope(credentials, time)}`,
    'X-Amz-Date': time,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': headers.names,
    ...request.query,
  })
  const canonical = [request.method, path, query, headers.lines, headers.names, 'UNSIGNED-PAYLOAD']
  return `${origin}${path}?${query}&X-Amz-Signature=${sign(credentials, time, canonical)}`
}

function locate({ bucket, host, pathStyle }: Credentials, key: string) {
  const path = `/${encodeKey(key)}`
  return pathStyle
    ? { origin: `http://${host}`, host, path: `/${bucket}${path}` }
    : { origin: `https://${bucket}.${host}`, host: `${bucket}.${host}`, path }
}

/* Values are normalized the same way the verifier normalizes them (leading, trailing and repeated spaces), and are sent normalized. */
function canonicalHeaders(raw: Record<string, string>) {
  const entries = Object.entries(raw)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replaceAll(/[ \t]+/gu, ' ')] as const)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
  return {
    values: Object.fromEntries(entries),
    lines: entries.map(([name, value]) => `${name}:${value}\n`).join(''),
    names: entries.map(([name]) => name).join(';'),
  }
}

function canonicalQuery(query: Record<string, string>): string {
  return Object.entries(query)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .join('&')
}

function encode(value: string): string {
  return encodeURIComponent(value).replaceAll(
    /[!'()*]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

/* `20260115T120000Z`: the day is the first eight characters. */
function timestamp(): string {
  return new Date().toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
}

function scope({ region }: Credentials, time: string): string {
  return `${time.slice(0, 8)}/${region}/s3/aws4_request`
}

function sign(credentials: Credentials, time: string, canonicalRequest: string[]): string {
  const toSign = ['AWS4-HMAC-SHA256', time, scope(credentials, time), sha256(canonicalRequest.join('\n'))]
  const key = [time.slice(0, 8), credentials.region, 's3', 'aws4_request'].reduce<string | Buffer>(
    (derived, part) => createHmac('sha256', derived).update(part).digest(),
    `AWS4${credentials.secret}`,
  )
  return createHmac('sha256', key).update(toSign.join('\n')).digest('hex')
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}
