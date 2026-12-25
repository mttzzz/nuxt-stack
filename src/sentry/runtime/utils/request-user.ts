/** The request's user as Sentry fields. The result has no empty fields. */
export function requestUser(user: unknown): Record<string, string> {
  if (typeof user !== 'object' || user === null) return {}
  const { id, email, name }: { id?: unknown; email?: unknown; name?: unknown } = user
  const fields = Object.entries({ id, email, username: name })
  return Object.fromEntries(
    fields.filter((field): field is [string, string] => typeof field[1] === 'string' && field[1] !== ''),
  )
}
