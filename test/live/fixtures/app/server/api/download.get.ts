import { defineHandler } from 'nitro/h3'

export default defineHandler(
  () => new Response('отчёт', { headers: { 'content-disposition': 'attachment; filename="report.txt"' } }),
)
