import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'

import type { Nuxt } from 'nuxt/schema'

import { useNewVersion, whenBuildChecked } from '../../src/version/index.ts'
import { setupVersion } from '../../src/version/setup.ts'
import { state } from '../../src/version/state.ts'
import { BUILD_HEADER, createBuildWatch } from '../../src/version/watch.ts'

/* Сверка сборки против настоящего HTTP: `latest.json` CDN и поды, называющие сборку заголовком. */

const current = 'build-current'
const next = 'build-new'

/* Сборка из `latest.json`; `'silent'` — CDN не отвечает. */
let latest: string
/* Ответы подов на HEAD по порядку; `''` — без заголовка; кончились — повторяется последний. */
let pods: string[]
let latestRequests = 0
let probes = 0

const server = Bun.serve({
  port: 0,
  idleTimeout: 30,
  fetch(request) {
    if (new URL(request.url).pathname === '/latest.json') {
      latestRequests += 1
      return latest === 'silent' ? Promise.withResolvers<Response>().promise : Response.json({ id: latest })
    }
    probes += 1
    const build = pods.length > 1 ? pods.shift()! : pods[0]!
    return new Response(null, build === '' ? {} : { headers: { [BUILD_HEADER]: build } })
  },
})

afterAll(() => server.stop(true))

/* Паузу между проверками считают по `Date.now()`. */
const later = (ms: number) => setSystemTime(Date.now() + ms)

afterEach(() => {
  setSystemTime()
})

beforeEach(() => {
  latest = next
  pods = [next]
  latestRequests = 0
  probes = 0
})

function watching() {
  const found: string[] = []
  const url = `http://127.0.0.1:${String(server.port)}`
  const watch = createBuildWatch({
    buildId: current,
    latestUrl: `${url}/latest.json`,
    pageUrl: () => `${url}/page`,
    onNewBuild: (build) => found.push(build),
    request: fetch,
  })
  return { watch, found }
}

describe('пробы подов решают, можно ли переезжать', () => {
  test.each([
    ['окно выкатки: поды отвечают по-разному', [next, current, next, next], []],
    ['все поды на новой сборке', [next], [next]],
    ['CDN впереди: поды ещё на своей', [current], []],
    ['упавшие пробы выбывают, остальные согласны', ['', next, next, ''], [next]],
    ['не ответил никто', [''], []],
    ['упавшая проба не делает согласными разных', [next, '', current, next], []],
  ])('%s', async (_name, answers, expected) => {
    pods = [...answers]
    const { watch, found } = watching()

    await watch.poll()

    expect(found).toEqual(expected)
    expect(probes).toBe(4)
  })

  test('о каждой сборке — один раз, о следующей — снова; поды вернулись на свою — переезжать некуда', async () => {
    const { watch, found } = watching()
    await watch.poll()
    later(16_000)
    await watch.poll()
    pods = ['build-newer']
    latest = 'build-newer'
    later(16_000)
    await watch.poll()

    expect(found).toEqual([next, 'build-newer'])
    expect(watch.newBuild()).toBe('build-newer')

    pods = [current]
    later(16_000)
    await watch.poll()

    expect(watch.newBuild()).toBeUndefined()
  })
})

describe('`latest.json` называет свою сборку: одной сверке мало', () => {
  beforeEach(() => {
    latest = current
  })

  test('чужой верит со второй согласной, не раньше чем через минуту; тогда и outdated', async () => {
    const { watch, found } = watching()
    await watch.suspect(next)
    later(16_000)
    await watch.suspect(next)
    expect(found).toEqual([])
    expect(await watch.status()).toBe('current')

    later(45_000)
    await watch.suspect(next)

    expect(found).toEqual([next])
    expect(await watch.status()).toBe('outdated')
  })

  test('вторую сверку приносит и опрос: ответов API может не быть', async () => {
    const { watch, found } = watching()
    await watch.suspect(next)
    later(61_000)

    await watch.poll()

    expect(found).toEqual([next])
  })

  test.each([
    ['поды ответили по-разному', [next, current, next, next]],
    ['все ответили своей', [current]],
  ])('%s → счёт сначала', async (_name, between) => {
    const { watch, found } = watching()
    await watch.suspect(next)
    later(30_000)
    pods = [...between]
    await watch.suspect('build-other')
    later(31_000)
    pods = [next]

    await watch.suspect(next)

    expect(found).toEqual([])
  })

  test('не ответил никто → ничего не узнали, счёт идёт дальше', async () => {
    const { watch, found } = watching()
    await watch.suspect(next)
    later(30_000)
    pods = ['']
    await watch.suspect(next)
    later(31_000)
    pods = [next]

    await watch.suspect(next)

    expect(found).toEqual([next])
  })
})

describe('проверка после ошибки отрисовки', () => {
  test('пауза опроса её не держит: опрос только что видел прежнюю сборку', async () => {
    latest = current
    pods = [current]
    const { watch, found } = watching()
    await watch.poll()
    later(8000)
    latest = next
    pods = [next]

    await watch.recheck()

    expect(found).toEqual([next])
  })

  test('на пачку ошибок — одна, следующая не раньше чем через 15 с', async () => {
    latest = current
    const { watch } = watching()

    await Promise.all([watch.recheck(), watch.recheck()])
    later(5000)
    await watch.recheck()
    expect(latestRequests).toBe(1)

    later(11_000)
    await watch.recheck()
    expect(latestRequests).toBe(2)
  })
})

describe('поводы для сверки', () => {
  test('`latest.json` называет свою сборку → подов не спрашивает', async () => {
    latest = current
    const { watch } = watching()

    await watch.poll()

    expect(probes).toBe(0)
  })

  test('опрос не чаще раза в 15 с, а пока идёт — отдаёт ту же проверку', async () => {
    const { watch, found } = watching()

    const first = watch.poll()
    await watch.poll()
    expect(found).toEqual([next])
    await first
    await watch.poll()

    expect(latestRequests).toBe(1)
  })

  test('под назвал другую сборку → пробы сразу; свою и уже известную не проверяет', async () => {
    const { watch, found } = watching()

    await watch.suspect(current)
    expect(probes).toBe(0)

    await watch.suspect(next)
    later(16_000)
    await watch.suspect(next)

    expect(found).toEqual([next])
    expect(probes).toBe(4)
  })

  test('свежий `latest.json` другой сборки и поды с ней согласны → outdated', async () => {
    const { watch, found } = watching()

    expect(await watch.status()).toBe('outdated')

    expect(found).toEqual([next])
  })

  test('поды отвечают по-разному, а `latest.json` от другой → outdated: сокет мог сесть на новый', async () => {
    pods = [next, current]
    const { watch, found } = watching()

    expect(await watch.status()).toBe('outdated')

    expect(found).toEqual([])
  })

  test('выкатку откатили, а `latest.json` от неё остался → поды называют свою → current', async () => {
    pods = [current]
    const { watch } = watching()

    expect(await watch.status()).toBe('current')
    expect(await watch.status()).toBe('current')
  })

  test('вкладка узнала о другой, а поды вернулись → ответ своей сборки снимает находку', async () => {
    const { watch } = watching()
    await watch.poll()
    pods = [current]
    later(16_000)

    await watch.suspect(current)

    expect(watch.newBuild()).toBeUndefined()
  })

  test('поды вернулись без запросов API → whenBuildChecked спрашивает их сам', async () => {
    const { watch } = watching()
    await watch.poll()
    pods = [current]
    latest = current

    expect(await watch.status()).toBe('current')
    expect(watch.newBuild()).toBeUndefined()
  })

  test('сборка своя → current', async () => {
    latest = current
    const { watch } = watching()

    expect(await watch.status()).toBe('current')
  })

  test('CDN молчит → через 5 с current', async () => {
    latest = 'silent'
    const { watch } = watching()
    const startedAt = performance.now()

    expect(await watch.status()).toBe('current')
    expect(performance.now() - startedAt).toBeGreaterThan(4500)
    expect(performance.now() - startedAt).toBeLessThan(7000)
  }, 10_000)
})

test('вне вкладки (сервер, юнит-тест) — тишина: ни подписки, ни ожидания', async () => {
  useNewVersion({ notify: () => expect.unreachable('на сервере сообщать некому') })

  /* Состояние модуля на сервере общее на все запросы: оставлять в нём чужие замыкания нельзя. */
  expect(state.options).toBeUndefined()
  expect(await whenBuildChecked()).toBe('current')
})

test('без манифеста сборки опрашивать нечего: сборка проекта падает, а не молчит', () => {
  /* Проверка стоит до первого обращения к Nuxt, поэтому целого приложения не нужно. */
  const options = { dev: false, experimental: { appManifest: false, checkOutdatedBuildInterval: 1000 } }

  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- проверке нужны только эти настройки */
  const nuxt = { options } as unknown as Nuxt

  expect(() => setupVersion(nuxt)).toThrow('experimental.appManifest')
})
