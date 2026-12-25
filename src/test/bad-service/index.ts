/* КЛИЕНТ ПРОЕКТА ПРОТИВ ПЛОХОЙ СЛУЖБЫ. «Не ответила» под видом «такого нет» не видно нигде: ни ошибки, ни строки в журнале. Поэтому набор
   сравнивает слова: что клиент вернул или бросил, то и увидит человек. */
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
  /** Клиент проекта, который идёт к службе по этому адресу. Его ответ или слова его ошибки увидит человек. */
  call: (baseUrl: string) => Promise<unknown>
  /**
   * Здоровый ответ, каждый раз новый. В JSON — только поля, без которых клиенту нельзя: их по очереди переименуют. Тело клиент не читает —
   * `new Response()`.
   */
  healthy: () => Response
  /** Честное «такого нет»: 404, пустой список, отказ по делу. */
  none: () => Response
  /** Срок самого клиента вместе с повторами и запас. */
  withinMs: number
  /** Запрос что-то меняет у службы, и вслепую его не повторяют. */
  changes?: boolean
  /** Свои странности, словами после «служба»: `{ 'прислала пустой список': () => Response.json([]) }`. */
  own?: Readonly<Record<string, () => Response>>
}

/** Слова клиента одной короткой строкой. */
function wordsOf(outcome: Outcome): string {
  const text = 'error' in outcome ? outcome.error : Bun.inspect(outcome.value, { compact: true })
  return text.replaceAll(/\s+/gu, ' ').slice(0, 200)
}

/** Заполненные поля значения; у ошибки, строки и списка их нет. */
function fieldsOf(outcome: Outcome): Set<string> {
  const value = 'value' in outcome ? outcome.value : undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return new Set()
  return new Set(Object.entries(value).flatMap(([key, item]) => (item === undefined || item === null ? [] : [key])))
}

/** Отказ с кодом 4xx: запроса служба не исполняла, а сказать об этом клиент вправе по-своему. */
const isRefused = (status = 0): boolean => status >= 400 && status < 500

/** Первый зовёт, остальные ждут того же. */
function once<Result>(run: () => Promise<Result>): () => Promise<Result> {
  let result: Promise<Result> | undefined
  return () => (result ??= run())
}

function report(problems: readonly string[]): void {
  if (problems.length > 0) throw new Error(problems.join('\n'))
}

/** Служба ведёт себя плохо всеми известными способами, а клиент обязан сказать об этом в срок и не теми словами, что «такого нет». */
export function badServiceRules(
  client: string,
  { call, healthy, none, withinMs, changes = false, own = {} }: BadServiceKit,
): void {
  const ask = (answer: Answer): Promise<Visit> => visit(call, answer, withinMs)
  const down = once(() => ask(DOWN))

  /** Дважды одно и то же: слова со временем или номером не совпали бы ни с чем, и правила молчали бы. */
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

  /** Клиент говорит то же, что на здоровый ответ, или отдаёт значение с дырой. */
  async function looksHealthy(outcome: Outcome, sound: Outcome, status: number | undefined): Promise<boolean> {
    if (Bun.deepEquals(outcome, sound)) return true
    if ('error' in outcome || isRefused(status)) return false
    /* Сказать о сбое клиент умеет: на 503 сказал. Сказал ошибкой — любое значение вместо неё пустое или с дырой. Сказал значением — ответ с дырой
       выдают поля: они из здорового ответа, а не из отказа. */
    const { outcome: failure } = await down()
    if (failure === undefined) return false
    if ('error' in failure) return true
    const fields = fieldsOf(outcome)
    return fields.isSubsetOf(fieldsOf(sound)) && !fields.isSubsetOf(fieldsOf(failure))
  }

  /** По фразе на каждое нарушенное правило. */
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
      /* Вверх: часы клиента считают миллисекунды целыми. */
      return next ? [{ ...request, afterMs: Math.ceil(next.at - request.at) }] : []
    })
    const hasty = repeats.find(({ afterMs, retryAfterMs }) => afterMs < retryAfterMs)
    if (hasty) {
      const pause = `через ${hasty.afterMs} мс вместо ${hasty.retryAfterMs}`
      problems.push(`служба ${what}, а клиент вернулся ${pause}: его закроют надолго, и ответа не получит никто`)
    }
    /* 503 — служба запроса не приняла. После всего, кроме него и 4xx, запрос мог быть исполнен. */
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
    /* Последней: клиент, который после 429 придерживает все свои запросы, задержал бы ими чужое правило. */
    'просит зайти через минуту (429)': BUSY,
  }

  /* Срок 0 — без срока: каждый вызов кончается сам, через `withinMs`. */
  describe(`${client}: служба ведёт себя плохо`, () => {
    it('ответ и «такого нет» звучат по-разному', async () => void (await proof()), 0)

    if (/[/+]json\b/u.test(sample.headers.get('content-type') ?? '')) {
      it('служба переименовала поле', async () => {
        const answers = await proof()
        const problems: string[] = []
        for (const [field, json] of renamings(await healthy().json())) {
          const seen = await ask(() => Response.json(json, healthy()))
          /* Спросил и ответил по-прежнему — поле ему не нужно. */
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
