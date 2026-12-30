import type { ServerRequest } from 'srvx'
import { limitRequestBody } from 'srvx/body-limit'

import { createOwnError } from '../errors/own.ts'
import { say } from '../words/errors/index.ts'

/* REQUEST BODY LIMIT is here, not in Bun: at 128 MB Bun returns an empty 413 before any code, and the person never learns why. */

const DEFAULT_MB = 128
const MEGABYTE = 1024 * 1024

/** The limit of a path: by its exact address, else by the first pattern that fits, where `*` stands for one segment. */
function limitsOf(limitsMb: Readonly<Record<string, number>>): (path: string) => number {
  const exact = new Map(Object.entries(limitsMb))
  const patterns = [...exact]
    .map(([address, limitMb]) => ({ parts: address.split('/'), limitMb }))
    .filter(({ parts }) => parts.includes('*'))
  return (path) => {
    const known = exact.get(path)
    if (known !== undefined || patterns.length === 0) return known ?? DEFAULT_MB
    const segments = path.split('/')
    const found = patterns.find(
      ({ parts }) =>
        parts.length === segments.length &&
        parts.every((part, index) => (part === '*' ? segments[index] !== '' : part === segments[index])),
    )
    return found?.limitMb ?? DEFAULT_MB
  }
}

/** Gives back a request whose body is within the limits, or a ready refusal in words. */
export function createBodyLimit(
  limitsMb: Readonly<Record<string, number>>,
): (request: ServerRequest) => ServerRequest | Response {
  const limitOf = limitsOf(limitsMb)
  return (request) => limitBody(request, limitOf)
}

function limitBody(request: ServerRequest, limitOf: (path: string) => number): ServerRequest | Response {
  const length = request.headers.get('content-length')
  if (length === null && !request.headers.has('transfer-encoding')) return request
  const limitMb = limitOf(new URL(request.url).pathname)
  const refusal = () =>
    createOwnError({
      statusCode: 413,
      code: 'BODY_TOO_LARGE',
      message: say.refusals.BODY_TOO_LARGE({ limitMb }),
      said: { word: 'BODY_TOO_LARGE', values: { limitMb } },
    })
  /* Chunked body: its size is seen only along the way, and whoever reads it gets the refusal. */
  if (length === null) return limitRequestBody(request, limitMb * MEGABYTE, { createError: refusal })
  return Number(length) > limitMb * MEGABYTE ? Response.json(refusal(), { status: 413 }) : request
}
