import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

/* Так отвечает выгрузка: вкладка от такого ответа никуда не уходит. */
export default defineAuthenticatedEventHandler(
  () =>
    new Response('a;b\n', {
      headers: { 'content-disposition': 'attachment; filename="report.csv"', 'content-type': 'text/csv' },
    }),
)
