import { setTimeout as delay } from 'node:timers/promises'

import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

/* Так отвечает выгрузка: вкладка от такого ответа никуда не уходит. Отвечает не сразу, как настоящая: пока ответа нет, WebKit не даёт
   вкладке ничего грузить. */
export default defineAuthenticatedEventHandler(async () => {
  await delay(500)
  return new Response('a;b\n', {
    headers: { 'content-disposition': 'attachment; filename="report.csv"', 'content-type': 'text/csv' },
  })
})
