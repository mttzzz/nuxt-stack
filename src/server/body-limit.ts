import type { ServerRequest } from 'srvx'
import { limitRequestBody } from 'srvx/body-limit'

import { createAppError } from '../errors/server.ts'
import { say } from '../words/errors/index.ts'
import { HAS_LANGUAGES } from '../words/index.ts'

/* REQUEST BODY LIMIT is here, not in Bun: at 128 MB Bun returns an empty 413 before any code, and the person never learns why. */

const DEFAULT_MB = 128
const MEGABYTE = 1024 * 1024

/** A request whose body is within the limits, or a ready refusal in words. */
export function limitBody(
  request: ServerRequest,
  limitsMb: Readonly<Record<string, number>>,
): ServerRequest | Response {
  const length = request.headers.get('content-length')
  if (length === null && !request.headers.has('transfer-encoding')) return request
  const limitMb = limitsMb[new URL(request.url).pathname] ?? DEFAULT_MB
  const refusal = () =>
    createAppError({
      statusCode: 413,
      code: 'BODY_TOO_LARGE',
      message: say.refusals.BODY_TOO_LARGE({ limitMb }),
      /* The tab says it in its own language. */
      ...(HAS_LANGUAGES && { details: { limitMb } }),
    })
  /* Chunked body: its size is seen only along the way, and whoever reads it gets the refusal. */
  if (length === null) return limitRequestBody(request, limitMb * MEGABYTE, { createError: refusal })
  return Number(length) > limitMb * MEGABYTE ? Response.json(refusal(), { status: 413 }) : request
}
