export interface Read {
  name: string
  user: string
  isCaused: boolean
  cache: string | null
}

export const STREAM_START = { offset: 0, epoch: '' }

/** What the test sees and sets. */
export const stand = {
  reads: [] as Read[],
  delays: {} as Record<string, number>,
  passes: 0,
  sessions: {} as Record<string, string>,
  /** Of a person, instead of none. */
  rights: {} as Record<string, string[]>,
  /** Names of the groups of a person, instead of the usual ones. */
  circles: {} as Record<string, string[]>,
  /** What `/api/rows` answers. */
  rows: [] as object[],
  /** Where `/api/rows` says its changes are pushed, and the passes for it, one after another; none left: refused. */
  channel: '',
  joins: [] as string[],
  /** Snapshots of the answers. */
  turns: {} as Record<string, { n: number; position: { offset: number; epoch: string } }>,
}

export const userOf = (headers: Headers): string | undefined =>
  /(?:^|; )user=(?<id>[\w-]+)/.exec(headers.get('cookie') ?? '')?.groups?.id

export function sessionOf(headers: Headers) {
  const id = userOf(headers)
  return id === undefined
    ? null
    : {
        user: { id, permissions: stand.rights[id] ?? [] },
        session: { id: stand.sessions[id] ?? `session-${id}`, token: `token-${id}` },
      }
}
