export interface Read {
  name: string
  user: string
  isCaused: boolean
  cache: string | null
}

/** What the test sees and sets. */
export const stand = {
  reads: [] as Read[],
  delays: {} as Record<string, number>,
  passes: 0,
  sessions: {} as Record<string, string>,
  /** What `/api/rows` answers. */
  rows: [] as object[],
}

export const userOf = (headers: Headers): string | undefined =>
  /(?:^|; )user=(?<id>[\w-]+)/.exec(headers.get('cookie') ?? '')?.groups?.id

export function sessionOf(headers: Headers) {
  const id = userOf(headers)
  return id === undefined
    ? null
    : { user: { id, permissions: [] }, session: { id: stand.sessions[id] ?? `session-${id}`, token: `token-${id}` } }
}
