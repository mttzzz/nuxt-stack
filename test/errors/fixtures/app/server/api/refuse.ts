import { createAppError } from '@mttzzz/nuxt-stack/errors/server'
import { defineHandler } from 'nuxt/server'

import { thrown } from '../utils/thrown'

export default defineHandler(() => {
  thrown.original = Object.assign(new Error('внутреннее'), {
    headers: new Headers({ 'x-upstream': 'secret' }),
    statusText: 'Upstream says no',
    unhandled: true,
  })
  throw createAppError({
    statusCode: 502,
    message: 'Сервис не ответил',
    code: 'UPSTREAM',
    details: { id: 1 },
    cause: thrown.original,
  })
})
