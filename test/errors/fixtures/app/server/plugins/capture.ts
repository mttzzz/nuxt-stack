import { definePlugin } from 'nitro'

import { thrown } from '../utils/thrown'

export default definePlugin((app) => {
  app.hooks.hook('error', (error) => {
    if (error.message === 'Сервис не ответил') thrown.seen = error
  })
})
