/** Envelope ingest URL from DSN `https://<key>@<host>/<project>`. A bad DSN fails the build, not silently loses prod events. */
export function tunnelIngestUrlOf(dsn: string): string {
  const url = URL.parse(dsn)
  const projectId = url?.pathname.replaceAll('/', '')
  if (!url?.host || !url.username || !projectId) throw new Error('[nuxt-stack] stack.sentry.dsn: это не DSN Sentry')
  return `${url.protocol}//${url.host}/api/${projectId}/envelope/`
}
