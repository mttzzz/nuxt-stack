import { setTimeout as delay } from 'node:timers/promises'

import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

/* This is how an export responds: the tab does not navigate anywhere on such a response. Like a real export,
   it does not respond immediately: while there is no response, WebKit does not let the tab load anything. */
export default defineAuthenticatedEventHandler(async () => {
  await delay(500)
  return new Response('a;b\n', {
    headers: { 'content-disposition': 'attachment; filename="report.csv"', 'content-type': 'text/csv' },
  })
})
