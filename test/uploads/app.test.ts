import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { $ } from 'bun'
import { type Browser, chromium, type Page } from 'playwright-core'

import type { UploadTicket } from '../../src/uploads/index.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { until } from '../jobs/until.ts'
import { startFront } from '../operations/front.ts'
import { buildFixture, installFixture, removeFixture } from '../sentry/helpers/app.ts'
import { type RunningServer, startServer } from '../server/helpers/fixture.ts'
import { openStorage, openUploadsDatabase, storageEnv, type UploadsTestDatabase } from './kit.ts'
import { openRoad, type Road } from './road.ts'

/* A consumer's production build, its server, real Postgres, S3 and browsers. */

setDefaultTimeout(120_000)

const MB = 1024 * 1024
const storageHost = storageEnv.NUXT_DO_SPACES_URL!
const storage = openStorage()

let database: UploadsTestDatabase
let dir: string
let server: RunningServer
let road: Road

beforeAll(async () => {
  database = await openUploadsDatabase(98)
  road = await openRoad(storageHost)
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['drizzle-orm', 'postgres'] })
  await buildFixture(dir, {})
  server = await startServer(dir, { POSTGRES_URL: database.url, ...storageEnv })
}, 300_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await road?.stop()
  await database?.close()
  await removeFixture(dir)
})

const tabs: Page[] = []

beforeEach(async () => {
  await database.client`truncate nuxt_stack_uploads.tickets, nuxt_stack_operations.operations, files restart identity`
  road.become('open')
})
afterEach(async () => {
  await Promise.all(tabs.splice(0).map((page) => page.context().close()))
  const { objects } = await storage.list({ prefix: 'uploads-app/' })
  await storage.deleteMany(objects.map(({ key }) => key))
})

const file = (name: string, mb: number, fill = 7) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.alloc(mb * MB, fill),
})

const records = () =>
  database.client<Array<{ deal: string; key: string; name: string; title: string }>>`select * from files order by id`

/** A tab of a signed-in person with the upload form. */
async function openTab(browser: Browser, url = server.origin) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  await context.addCookies([{ name: 'user', value: 'anna', url: new URL(url).origin }])
  const page = await context.newPage()
  tabs.push(page)
  /* Where the files went. */
  const puts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PUT') puts.push(new URL(request.url()).host === storageHost ? 'storage' : 'server')
  })
  await page.goto(url)
  const read = (id: string) => page.getByTestId(id).textContent()
  return {
    page,
    puts,
    choose: (...files: ReturnType<typeof file>[]) => page.setInputFiles('input[type=file]', files),
    press: (name: string) => page.getByRole('button', { name }).click(),
    /** Waits for the form's answer. */
    answer: () =>
      until('the answer of the form', async () => ((await read('answer')) === 'идёт' ? undefined : read('answer'))),
    percents: async () => ((await read('percents')) || '0').split(' ').map(Number),
    /** Waits until a file is on its way. */
    halfway: () =>
      until('a file on its way', async () => {
        const percent = Number((await read('percents'))?.split(' ').at(-1))
        return percent > 5 && percent < 90 ? true : undefined
      }),
  }
}

describe.each(engines.map(({ name, launch }) => [name, launch] as const))('%s', (_name, launch) => {
  let browser: Browser
  beforeAll(async () => {
    browser = await launch()
  })
  afterAll(() => browser?.close())

  test('files go straight to the storage byte for byte, and 100 % means written', async () => {
    const tab = await openTab(browser)
    const files = [file('акт.pdf', 3, 1), file('смета № 7.xlsx', 2, 2)]
    await tab.choose(...files)
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${3 * MB}, смета № 7.xlsx:${2 * MB}`)
    expect(tab.puts).toEqual(['storage', 'storage'])
    const stored = await Promise.all((await records()).map(({ key }) => storage.read(key, 5 * MB)))
    expect(stored.map((body, index) => body?.equals(files[index]!.buffer))).toEqual([true, true])
    const percents = await tab.percents()
    expect(percents).toEqual(percents.toSorted((a, b) => a - b))
    expect(percents.slice(-2)).toEqual([99, 100])
  })

  test('the answer of the write was lost and the person pressed again: the file does not travel twice, one record', async () => {
    const tab = await openTab(browser)
    await tab.page.route(
      '**/api/deals/1/files',
      async (route) => {
        await route.fetch()
        await route.abort()
      },
      { times: 1 },
    )
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')
    expect(await tab.answer()).toContain('Неизвестно, выполнилось ли действие')

    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}`)
    expect(tab.puts).toEqual(['storage'])
    expect(await records()).toHaveLength(1)
  })

  test('two clicks in a row: one file and one record', async () => {
    const tab = await openTab(browser)
    await tab.choose(file('акт.pdf', 1))
    await tab.page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Сохранить')!
      button.click()
      button.click()
    })

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}`)
    await until('both answers', async () =>
      (await tab.percents()).filter((it) => it === 100).length > 1 ? true : undefined,
    )
    expect(tab.puts).toEqual(['storage'])
    expect(await records()).toHaveLength(1)
  })

  test('the storage cuts the upload: the files go through the server, and the storage is tried once', async () => {
    const tab = await openTab(browser)
    await tab.page.route(`http://${storageHost}/**`, (route) => route.abort())
    await tab.choose(file('акт.pdf', 1), file('смета.xlsx', 1))
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}, смета.xlsx:${MB}`)
    expect(tab.puts).toEqual(['storage', 'server', 'server'])
  })

  test('a ticket that expired while the form stood: the next press uploads again and saves', async () => {
    const tab = await openTab(browser)
    await tab.page.route('**/api/deals/1/files', (route) => route.abort(), { times: 1 })
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')
    await tab.answer()
    await database.client`update nuxt_stack_uploads.tickets set expires_at = now()`

    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}`)
    expect(tab.puts).toHaveLength(2)
  })

  test('the same file sent to another deal after a failed save is saved at the first try', async () => {
    const tab = await openTab(browser)
    await tab.page.route('**/api/deals/1/files', (route) => route.abort(), { times: 1 })
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')
    await tab.answer()

    await tab.page.getByTestId('deal').fill('2')
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}`)
    expect((await records()).map(({ deal }) => deal)).toEqual(['2'])
    expect(tab.puts).toEqual(['storage', 'storage'])
  })

  test('a write that refuses fresh tickets too is asked once more and no further', async () => {
    const tab = await openTab(browser)
    let writes = 0
    await tab.page.route('**/api/deals/1/files', (route) => {
      writes += 1
      if (writes === 1) return route.abort()
      const json = { statusCode: 422, message: 'Файл уже сохранён', data: { code: 'UPLOAD_NOT_FOUND' } }
      return route.fulfill({ status: 422, json })
    })
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')
    await tab.answer()
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe('Файл уже сохранён')
    expect(writes).toBe(3)
    expect(tab.puts).toHaveLength(2)
  })

  /* The routes stay for the whole test: Playwright switches interception off when one with `times` is spent, and the request in flight at
     that moment, the way through the server here, goes unreported. */
  test('a way through the server that fails sends the next attempt straight to the storage again', async () => {
    const tab = await openTab(browser)
    let direct = 0
    let relayed = 0
    await tab.page.route(`http://${storageHost}/**`, (route) => {
      direct += 1
      return direct === 1 ? route.abort() : route.continue()
    })
    await tab.page.route('**/api/uploads?*', (route) => {
      relayed += 1
      return relayed === 2 ? route.fulfill({ status: 413 }) : route.continue()
    })
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')
    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}`)
    await tab.choose(file('смета.xlsx', 1))
    await tab.press('Сохранить')
    expect(await tab.answer()).toBe('Файл «смета.xlsx» не загрузился, попробуйте ещё раз')

    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено смета.xlsx:${MB}`)
    expect(tab.puts).toEqual(['storage', 'server', 'server', 'storage'])
  })

  test('a refusal the storage answers with does not move the tab to the server', async () => {
    const tab = await openTab(browser)
    let direct = 0
    await tab.page.route(`http://${storageHost}/**`, (route) => {
      direct += 1
      const busy = { status: 503, headers: { 'access-control-allow-origin': '*' } }
      return direct === 1 ? route.fulfill(busy) : route.continue()
    })
    await tab.choose(file('акт.pdf', 1), file('смета.xlsx', 1))
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}, смета.xlsx:${MB}`)
    expect(tab.puts).toEqual(['storage', 'server', 'storage'])
  })
})

describe('Chromium with a road of its own to the storage', () => {
  let browser: Browser
  beforeAll(async () => {
    const [host] = storageHost.split(':')
    browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${host} 127.0.0.1:${road.port}`] })
  })
  afterAll(() => browser?.close())

  test.each(['silent', 'no-cors'] as const)(
    'the storage cannot be reached (%s): the file goes through the server, and the next one does not try the direct way',
    async (state) => {
      road.become(state)
      const tab = await openTab(browser)
      const files = [file('акт.pdf', 2, 1), file('смета.xlsx', 1, 2)]
      await tab.choose(...files)
      await tab.press('Сохранить')

      expect(await tab.answer()).toBe(`сохранено акт.pdf:${2 * MB}, смета.xlsx:${MB}`)
      expect(tab.puts.filter((to) => to === 'server')).toHaveLength(2)
      expect(road.preflights()).toBe(1)
      const stored = await Promise.all((await records()).map(({ key }) => storage.read(key, 5 * MB)))
      expect(stored.map((body, index) => body?.equals(files[index]!.buffer))).toEqual([true, true])
    },
  )

  test('an answer lost after the file left does not move the tab to the server', async () => {
    road.become('unread')
    const tab = await openTab(browser)
    await tab.choose(file('акт.pdf', 1), file('смета.xlsx', 1))
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${MB}, смета.xlsx:${MB}`)
    expect(tab.puts).toEqual(['storage', 'server', 'storage', 'server'])
  })

  test('cancel halfway: no file, no record; the next press uploads from the start', async () => {
    road.become('slow')
    const tab = await openTab(browser)
    await tab.choose(file('ролик.mp4', 20))
    await tab.press('Сохранить')
    await tab.halfway()
    await tab.press('Отмена')

    expect(await tab.answer()).toBe('отменено')
    expect(await records()).toHaveLength(0)
    expect((await storage.list({ prefix: 'uploads-app/' })).objects).toEqual([])

    road.become('open')
    await tab.press('Сохранить')
    expect(await tab.answer()).toBe(`сохранено ролик.mp4:${20 * MB}`)
  })

  test('a new version is out while a file is on its way: «Обновить» does not cut it off and reloads once all is written', async () => {
    road.become('slow')
    const tab = await openTab(browser)
    /* The pods answer with another build. */
    await tab.page.route('**/*', async (route) => {
      const request = route.request()
      if (request.url().includes('/builds/latest.json')) return route.fulfill({ json: { id: 'next', timestamp: 1 } })
      if (request.method() === 'HEAD') return route.fulfill({ headers: { 'x-app-build-id': 'next' } })
      return route.fallback()
    })
    await tab.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await tab.page.getByRole('button', { name: 'Обновить' }).waitFor()
    await tab.choose(file('ролик.mp4', 20))
    await tab.press('Сохранить')
    await tab.halfway()

    const reloaded = tab.page.waitForEvent('load')
    await tab.press('Обновить')
    expect(await tab.answer()).not.toBe('обновить: true')
    await reloaded

    expect((await records()).map(({ name }) => name)).toEqual(['ролик.mp4'])
  })
})

test('Chromium re-sent the write itself after a dropped HTTP/2 connection: one record, and the page sees its answer', async () => {
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
  await $`openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout ${key} -out ${cert}`.quiet()
  const front = await startFront([server.origin], {
    key: await readFile(key, 'utf8'),
    cert: await readFile(cert, 'utf8'),
  })
  const browser = await chromium.launch()
  try {
    const tab = await openTab(browser, `${front.origin}/?delay=1500`)
    await tab.page.route(
      '**/api/deals/1/files',
      async (route) => {
        front.dropNext()
        await route.continue()
      },
      { times: 1 },
    )
    await tab.choose(file('акт.pdf', 2))
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe(`сохранено акт.pdf:${2 * MB}`)
    expect(front.posts.filter(({ path }) => path.endsWith('/files'))).toHaveLength(2)
    expect(await records()).toHaveLength(1)
    /* A browser does not let an https page reach the lane's http storage: the file came through the server. */
    expect(tab.puts.at(-1)).toBe('server')
  } finally {
    await browser.close()
    await front.stop()
  }
})

test('the storage is down for the server too: the person sees its words', async () => {
  const down = await startServer(dir, { POSTGRES_URL: database.url, ...storageEnv, NUXT_DO_SPACES_URL: '127.0.0.1:1' })
  const browser = await chromium.launch()
  try {
    const tab = await openTab(browser, down.origin)
    await tab.choose(file('акт.pdf', 1))
    await tab.press('Сохранить')

    expect(await tab.answer()).toBe('Файл «акт.pdf»: Хранилище временно недоступно, попробуйте ещё раз')
  } finally {
    await browser.close()
    down.kill('SIGKILL')
  }
})

/** A file on disk that has nothing but a size. */
async function sparse(mb: number) {
  const path = join(dir, `${mb}.bin`)
  await $`truncate -s ${mb}M ${path}`
  return Bun.file(path)
}

const as = (user: string) => ({ cookie: `user=${user}` })

async function issue(size: number): Promise<UploadTicket> {
  const response = await fetch(`${server.origin}/api/deals/1/uploads`, {
    method: 'POST',
    headers: { ...as('anna'), 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'архив.zip', type: 'application/zip', size }),
  })
  return (await response.json()) as UploadTicket
}

const relay = ({ relayUrl }: UploadTicket, body: BodyInit, headers: Record<string, string> = as('anna')) =>
  fetch(server.origin + relayUrl!, { method: 'PUT', headers, body })

describe('the way through the server', () => {
  test('200 MB arrive byte for byte and cost the server many times less memory', async () => {
    const pid = readdirSync('/proc').find((name) => {
      try {
        return /^\d+$/u.test(name) && readlinkSync(`/proc/${name}/cwd`) === dir
      } catch {
        return false
      }
    })!
    const memory = (field: 'VmRSS' | 'VmHWM') =>
      Number(new RegExp(`${field}:\\s+(\\d+)`, 'u').exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024
    const path = join(dir, 'random.bin')
    await $`head -c ${200 * MB} /dev/urandom > ${path}`
    const digest = async (stream: ReadableStream<Uint8Array>) => {
      const hash = new Bun.CryptoHasher('sha256')
      for await (const chunk of stream) hash.update(chunk)
      return hash.digest('hex')
    }
    const ticket = await issue(200 * MB)
    /* The peak is counted anew. */
    writeFileSync(`/proc/${pid}/clear_refs`, '5')
    const before = memory('VmRSS')

    const response = await relay(ticket, Bun.file(path))

    expect(response.status).toBe(200)
    const spent = memory('VmHWM') - before
    process.stdout.write(
      `way through the server, 200 MB: server memory ${before.toFixed(0)} MB, plus ${spent.toFixed(0)} MB\n`,
    )
    expect(spent).toBeLessThan(64)
    const stored = await fetch(storage.presignRead(ticket.key))
    expect(await digest(stored.body!)).toBe(await digest(Bun.file(path).stream()))
  })

  test('a foreign ticket, a guest, another size, an expired and a spent ticket are refused in words, and nothing is stored', async () => {
    const body = new Uint8Array(1_000)
    const ticket = await issue(1_000)
    const answer = async (sent: Promise<Response>) => {
      const response = await sent
      return { status: response.status, body: await response.json() }
    }

    expect(await answer(relay(ticket, body, as('boris')))).toMatchObject({ status: 422 })
    expect(await answer(relay(ticket, body, {}))).toMatchObject({ status: 401 })
    expect(await answer(relay(ticket, body.slice(1)))).toMatchObject({
      status: 400,
      body: { message: 'Размер файла не тот, на который выдан билет' },
    })
    await database.client`update nuxt_stack_uploads.tickets set expires_at = now()`
    expect(await answer(relay(ticket, body))).toMatchObject({ status: 422 })
    expect(await storage.head(ticket.key)).toBeNull()
  })

  test('a client that cut the transfer leaves no half file, and it does not count as a storage failure', async () => {
    const ticket = await issue(50 * MB)
    const cancel = new AbortController()
    let sent = 0
    const body = new ReadableStream({
      async pull(controller) {
        sent += MB
        controller.enqueue(new Uint8Array(MB))
        if (sent === 10 * MB) cancel.abort()
        await Bun.sleep(5)
      },
    })
    const cut = fetch(server.origin + ticket.relayUrl!, {
      method: 'PUT',
      headers: { ...as('anna'), 'content-length': String(50 * MB) },
      body,
      signal: cancel.signal,
    })
    await expect(cut).rejects.toThrow()

    await server.printed('endpoint refused: Загрузка прервана')
    expect(await storage.head(ticket.key)).toBeNull()
    expect((await relay(ticket, await sparse(50))).status).toBe(200)
  })
})

describe('request body limit', () => {
  const post = (path: string, body: BodyInit, headers = {}) =>
    fetch(server.origin + path, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })
  /** A body without a length: what a client sends that does not know it. */
  const pieces = (mb: number, text = ' ') => {
    let left = mb
    return new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode(left > 0 ? text.repeat(MB) : '{"a":1}'))
        if (left === 0) controller.close()
        left -= 1
      },
    })
  }

  test.each<[string, () => Promise<Response>, number]>([
    ['with a length', async () => post('/api/length', await sparse(129)), 128],
    ['chunked', async () => post('/api/length', pieces(129)), 128],
    ['at an address with its own limit', async () => post('/api/uploads', await sparse(251)), 250],
  ])('over the limit, %s: refused in words, not with an empty 413', async (_name, send, limit) => {
    const response = await send()

    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({
      statusCode: 413,
      message: `Слишком большой запрос: сервер принимает до ${limit} МБ`,
      data: { code: 'BODY_TOO_LARGE' },
    })
  })

  test('an ordinary body reaches the endpoint, with a length and chunked', async () => {
    expect(await (await post('/api/length', '{"a":1}')).json()).toEqual({ length: 7 })
    expect(await (await post('/api/length', pieces(1))).json()).toEqual({ length: 7 })
  })
})
