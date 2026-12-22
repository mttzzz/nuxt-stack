import { defineHandler } from 'nuxt/server'

export default defineHandler((event) => {
  event.res.headers.set('content-disposition', 'attachment; filename="report.txt"')
  return 'report'
})
