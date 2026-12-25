/* THE PROJECT'S CLIENT AGAINST A BAD SERVICE. "Did not answer" passing for "no such thing" is visible
   nowhere: no error, no log line. So the suite compares words: what the client returned or threw is what
   a person will see. */
import { describe, it } from 'bun:test'

import {
  type Answer,
  BUSY,
  DOWN,
  drip,
  GATEWAY_TIMEOUT,
  type Outcome,
  PAGE,
  renamings,
  SILENCE,
  tear,
  visit,
  type Visit,
} from './server.ts'

export interface BadServiceKit {
  /** The project's client that calls the service at this address. A person will see its response or the words of its error. */
  call: (baseUrl: string) => Promise<unknown>
  /**
   * A healthy response, a new one each time. In JSON, only the fields the client can't do without:
   * they are renamed one by one. If the client does not read the body, `new Response()`.
   */
  healthy: () => Response
  /** An honest "no such thing": 404, an empty list, a refusal on the merits. */
  none: () => Response
  /** The client's own deadline including retries, plus a margin. */
  withinMs: number
  /** The request changes something in the service, and it is not retried blindly. */
  changes?: boolean
  /** Its own quirks, worded to follow «служба»: `{ 'прислала пустой список': () => Response.json([]) }`. */
  own?: Readonly<Record<string, () => Response>>
}

/** The client's words as one short line. */
function wordsOf(outcome: Outcome): string {
  const text = 'error' in outcome ? outcome.error : Bun.inspect(outcome.value, { compact: true })
  return text.replaceAll(/\s+/gu, ' ').slice(0, 200)
}

/** The filled fields of a value; an error, a string and a list have none. */
function fieldsOf(outcome: Outcome): Set<string> {
  const value = 'value' in outcome ? outcome.value : undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return new Set()
  return new Set(Object.entries(value).flatMap(([key, item]) => (item === undefined || item === null ? [] : [key])))
}

/** A refusal with a 4xx code: the service did not execute the request, and the client may say so in its own way. */
const isRefused = (status = 0): boolean => status >= 400 && status < 500

/** The first one calls, the rest wait for the same result. */
function once<Result>(run: () => Promise<Result>): () => Promise<Result> {
  let result: Promise<Result> | undefined
  return () => (result ??= run())
}

function report(problems: readonly string[]): void {
  if (problems.length > 0) throw new Error(problems.join('\n'))
}

/** The service misbehaves in every known way, and the client must report it in time, in words other than those for "no such thing". */
export function badServiceRules(
  client: string,
  { call, healthy, none, withinMs, changes = false, own = {} }: BadServiceKit,
): void {
  const ask = (answer: Answer): Promise<Visit> => visit(call, answer, withinMs)
  const down = once(() => ask(DOWN))

  /** The same thing twice: words with a time or a number in them would match nothing, and the rules would stay silent. */
  async function steadyOutcome(what: string, answer: Answer): Promise<Outcome> {
    const [first, second] = [await ask(answer), await ask(answer)]
    if (first.requests.length === 0 || second.requests.length === 0) {
      throw new Error(`служба готова дать ${what}, а клиент к ней не обратился: не взял адрес или ответил из памяти`)
    }
    if (first.outcome === undefined || second.outcome === undefined) {
      throw new Error(`служба дала ${what}, а клиент за ${withinMs} мс не сказал ничего`)
    }
    if (!Bun.deepEquals(first.outcome, second.outcome)) {
      const words = `${wordsOf(first.outcome)} и ${wordsOf(second.outcome)}`
      throw new Error(`служба дважды дала ${what}, а клиент сказал разное: ${words}. Меняющееся уберите в \`call\``)
    }
    return first.outcome
  }

  const proof = once(async () => {
    const answers = {
      healthy: await steadyOutcome('здоровый ответ', healthy),
      none: await steadyOutcome('«такого нет»', none),
    }
    if ('error' in answers.healthy) {
      const words = wordsOf(answers.healthy)
      throw new Error(`служба дала здоровый ответ, а клиент бросил ошибку: ${words}. Настоящая служба отвечает так же?`)
    }
    if (Bun.deepEquals(answers.healthy, answers.none)) {
      throw new Error(`здоровый ответ и «такого нет» у клиента звучат одинаково: ${wordsOf(answers.none)}`)
    }
    return answers
  })

  /** The client says the same as for a healthy answer, or returns a value with a hole in it. */
  async function looksHealthy(outcome: Outcome, sound: Outcome, status: number | undefined): Promise<boolean> {
    if (Bun.deepEquals(outcome, sound)) return true
    if ('error' in outcome || isRefused(status)) return false
    /* The client knows how to report a failure: it did on 503. If it reported it as an error, any value
       in its place is empty or has a hole. If it reported it as a value, an answer with a hole is given away
       by its fields: they come from the healthy answer, not from the failure one. */
    const { outcome: failure } = await down()
    if (failure === undefined) return false
    if ('error' in failure) return true
    const fields = fieldsOf(outcome)
    return fields.isSubsetOf(fieldsOf(sound)) && !fields.isSubsetOf(fieldsOf(failure))
  }

  /** One sentence per broken rule. */
  async function problemsOf(what: string, { outcome, requests }: Visit): Promise<string[]> {
    const answers = await proof()
    const last = requests.at(-1)
    if (last === undefined) return [`служба ${what}, а клиент к ней не обратился: ответил из памяти?`]
    const problems: string[] = []
    if (outcome === undefined) {
      problems.push(`служба ${what}, и клиент за ${withinMs} мс не сказал ничего: человек всё ещё ждёт`)
    } else if (Bun.deepEquals(outcome, answers.none)) {
      problems.push(`служба ${what}, а клиент отвечает как на «такого нет»: ${wordsOf(outcome)}`)
    } else if (await looksHealthy(outcome, answers.healthy, last.status)) {
      problems.push(`служба ${what}, а клиент отвечает, будто всё в порядке: ${wordsOf(outcome)}`)
    }

    const repeats = requests.flatMap((request, index) => {
      const next = requests.slice(index + 1).find(({ target }) => target === request.target)
      /* Rounded up: the client's clock counts milliseconds as integers. */
      return next ? [{ ...request, afterMs: Math.ceil(next.at - request.at) }] : []
    })
    const hasty = repeats.find(({ afterMs, retryAfterMs }) => afterMs < retryAfterMs)
    if (hasty) {
      const pause = `через ${hasty.afterMs} мс вместо ${hasty.retryAfterMs}`
      problems.push(`служба ${what}, а клиент вернулся ${pause}: его закроют надолго, и ответа не получит никто`)
    }
    /* 503: the service did not accept the request. After anything other than it and 4xx, the request may have been executed. */
    const blind = repeats.find(({ status }) => status !== 503 && !isRefused(status))
    if (changes && blind) {
      problems.push(`служба ${what}, а клиент послал ${blind.target} ещё раз: сделанное человеком может задвоиться`)
    }
    return problems
  }

  const sample = healthy()
  const misbehaviours: Record<string, Answer> = {
    молчит: SILENCE,
    ...(sample.body && {
      'цедит ответ по байту': drip(healthy),
      'обрывает ответ на середине': tear(healthy),
      'прислала пустой ответ': () => new Response('', healthy()),
    }),
    'не успела ответить шлюзу (504)': GATEWAY_TIMEOUT,
    'лежит (503)': DOWN,
    'прислала страницу HTML с кодом 200': PAGE,
    ...own,
    /* Last: a client that holds back all its requests after a 429 would delay another rule with them. */
    'просит зайти через минуту (429)': BUSY,
  }

  /* Timeout 0 means no timeout: every call ends by itself, after `withinMs`. */
  describe(`${client}: служба ведёт себя плохо`, () => {
    it('ответ и «такого нет» звучат по-разному', async () => void (await proof()), 0)

    if (/[/+]json\b/u.test(sample.headers.get('content-type') ?? '')) {
      it('служба переименовала поле', async () => {
        const answers = await proof()
        const problems: string[] = []
        for (const [field, json] of renamings(await healthy().json())) {
          const seen = await ask(() => Response.json(json, healthy()))
          /* It asked and answered as before: it does not need the field. */
          if (seen.requests.length > 0 && Bun.deepEquals(seen.outcome, answers.healthy)) continue
          problems.push(...(await problemsOf(`переименовала поле «${field}»`, seen)))
        }
        report(problems)
      }, 0)
    }

    for (const [what, answer] of Object.entries(misbehaviours)) {
      it(`служба ${what}`, async () => {
        await proof()
        report(await problemsOf(what, await (answer === DOWN ? down() : ask(answer))))
      }, 0)
    }
  })
}
