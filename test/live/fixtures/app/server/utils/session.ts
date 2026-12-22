/** Кому апгрейд отказывает, хотя `/api/session` считает вошедшим, и сколько раз апгрейд читал сессию. */
export const fixtureState = { refused: new Set<string>(), reads: 0 }

export const userOf = (headers: Headers): string | undefined =>
  /(?:^|; )user=(?<id>[\w-]+)/.exec(headers.get('cookie') ?? '')?.groups?.id
