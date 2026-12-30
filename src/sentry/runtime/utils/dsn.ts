/** `https://<key>@<host>/<project>`, as the SDK reads it: anything else it drops without a word, and all events with it. */
export function isDsn(text: string): boolean {
  return /^https?:\/\/\w+(?::\w*)?@(?:\[[\dA-Fa-f:.]+\]|[\w.-]+)(?::\d+)?(?:\/[\w.-]+)*\/\d+$/u.test(text)
}

/** The DSN of the pod: `SENTRY_DSN`, without it the one of the build. A slip in the variable must not silence a portal, only be heard. */
export function podDsn(asked: string | undefined, built: string): string {
  const dsn = asked?.trim()
  if (!dsn) return built
  if (isDsn(dsn)) return dsn
  /* The value is not printed: something secret may have got there by mistake. */
  /* oxlint-disable-next-line no-console -- said before Sentry is up, and about it */
  console.error('[nuxt-stack] SENTRY_DSN — не DSN Sentry (https://ключ@хост/номер), ошибки идут по адресу из сборки')
  return built
}
