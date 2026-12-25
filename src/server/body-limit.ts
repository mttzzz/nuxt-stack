import type { ServerRequest } from 'srvx'
import { limitRequestBody } from 'srvx/body-limit'

import { createAppError } from '../errors/server.ts'

/* ПРЕДЕЛ ТЕЛА ЗАПРОСА — здесь, а не в Bun: на 128 МБ тот отвечает пустым 413 раньше любого кода, и человек не узнаёт, в чём дело. */

const DEFAULT_MB = 128
const MEGABYTE = 1024 * 1024

/** Запрос, у которого тело в пределах, или готовый отказ словами. */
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
      message: `Слишком большой запрос: сервер принимает до ${String(limitMb)} МБ`,
    })
  /* Тело кусками: сколько в нём, видно только по дороге, и отказ получает тот, кто читает. */
  if (length === null) return limitRequestBody(request, limitMb * MEGABYTE, { createError: refusal })
  return Number(length) > limitMb * MEGABYTE ? Response.json(refusal(), { status: 413 }) : request
}
