/** Whom the upgrade refuses although `/api/session` treats them as signed in, and how many times the upgrade read the session. */
export const fixtureState = { refused: new Set<string>(), reads: 0 }

export const userOf = (headers: Headers): string | undefined =>
  /(?:^|; )user=(?<id>[\w-]+)/.exec(headers.get('cookie') ?? '')?.groups?.id
