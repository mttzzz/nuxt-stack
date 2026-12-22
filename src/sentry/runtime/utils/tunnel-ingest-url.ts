/** Адрес приёма конвертов из DSN `https://<ключ>@<хост>/<проект>`. Кривой DSN роняет сборку, а не молча теряет события в проде. */
export function tunnelIngestUrlOf(dsn: string): string {
  const url = URL.parse(dsn)
  const projectId = url?.pathname.replaceAll('/', '')
  if (!url?.host || !url.username || !projectId) throw new Error('[nuxt-stack] stack.sentry.dsn: это не DSN Sentry')
  return `${url.protocol}//${url.host}/api/${projectId}/envelope/`
}
