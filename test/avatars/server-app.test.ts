import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { connect } from 'node:net'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { defineAvatars } from '../../src/avatars/index.ts'
import { avatarsSchema } from '../../src/avatars/migrate.ts'
import { avatarAt, type AvatarSaved, UPLOAD_MAX_BYTES } from '../../src/avatars/types.ts'
import { OWN_VISIT } from '../../src/people/visit.ts'
import { engines } from '../errors/helpers/browsers.ts'
import { openTestDatabase, type TestDatabase } from '../jobs/database.ts'
import { until } from '../jobs/until.ts'
import { buildFixture, installFixture, listeningUrl, removeFixture, spawnServer } from '../sentry/helpers/app.ts'
import { type FakeSentry, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { type RunningServer, startDev, startServer } from '../server/helpers/fixture.ts'
import { animatedWebp, blankPng, photoJpeg, png, withExif } from './server-pictures.ts'

/* A consumer's production build, its server, real Postgres and both engines: the routes, the sign-in, the cache and what they cost. */

setDefaultTimeout(120_000)

let database: TestDatabase
let sentry: FakeSentry
let dir: string
let server: RunningServer

const podEnv = () => ({ POSTGRES_URL: database.url, SENTRY_DISABLED: '0', KUBERNETES_SERVICE_HOST: '10.0.0.1' })

beforeAll(async () => {
  sentry = startFakeSentry()
  database = await openTestDatabase(142)
  const { client } = database
  await client`drop schema if exists nuxt_stack_avatars cascade`
  await client`drop table if exists people, salons, sessions, signals`
  await client`create table people (id text primary key, image text)`
  await client`create table salons (id text primary key, image text)`
  await client`create table sessions (token text primary key, person text not null)`
  await client`create table signals (owner text not null)`
  await avatarsSchema().run(client, () => {})
  dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures/app'), project: ['drizzle-orm', 'postgres'] })
  /* A build asks no database: this one is not there. */
  await buildFixture(dir, { FIXTURE_DSN: sentry.dsn, POSTGRES_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' })
  server = await startServer(dir, podEnv())
}, 600_000)

afterAll(async () => {
  server?.kill('SIGKILL')
  await server?.exited
  await Promise.all([database?.client.end(), sentry?.stop(), dir && removeFixture(dir)])
})

beforeEach(async () => {
  const { client } = database
  await client`truncate nuxt_stack_avatars.owners, nuxt_stack_avatars.images, people, salons, sessions, signals`
  await client`insert into people (id) values ('anna'), ('boris'), ('boss')`
  await client`insert into salons (id) values ('1')`
  await client`insert into sessions (token, person) values ('anna', 'anna'), ('boris', 'boris'), ('boss', 'boss')`
})

let visits = 0
/* A cookie of its own for a test: what the server has kept about another's is not about this one. */
const who = (name: string): string => `user=${name}; test=${String((visits += 1))}`

const call = (cookie: string | undefined, method: string, path: string, init: RequestInit = {}) =>
  fetch(server.origin + path, {
    ...init,
    method,
    headers: { ...(cookie !== undefined && { cookie }), ...(init.headers as Record<string, string> | undefined) },
  })

const upload = (cookie: string, file: Uint8Array, type = 'image/png', path = '/api/avatars/mine') =>
  call(cookie, 'PUT', path, { body: new Uint8Array(file), headers: { 'content-type': type } })

const savedOf = async (response: Response): Promise<string> => {
  expect(response.status).toBe(200)
  const saved: AvatarSaved = await response.json()
  return saved.image!
}

const messageOf = async (response: Response): Promise<[number, string]> => {
  const refusal: { message: string } = await response.json()
  return [response.status, refusal.message]
}

const columnOf = async (table: 'people' | 'salons', id: string): Promise<string | null> => {
  const [row] = await database.client`select image from ${database.client(table)} where id = ${id}`
  return row!.image as string | null
}

const imagesKept = async (): Promise<number> => {
  const [row] = await database.client`select count(*)::int as n from nuxt_stack_avatars.images`
  return row!.n as number
}

const sizeOf = async (response: Response): Promise<string> => {
  const { width, height, format } = await new Bun.Image(await response.bytes()).metadata()
  return `${format} ${String(width)}x${String(height)}`
}

/* Far enough apart for a lossy copy of each to differ: the same bytes would be the same picture. */
const colour = (number: number) =>
  png({ width: 48, height: 48, pixel: () => [(number * 67) % 256, (number * 29) % 256, (number * 131) % 256, 255] })

/** A request byte by byte, for what `fetch` will not send; the answer as it came, once whole or the server has closed. */
function raw(head: readonly string[], body: readonly Uint8Array[] = [], { end = false } = {}): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const chunks: Buffer[] = []
  const answer = (): string => Buffer.concat(chunks).toString()
  const socket = connect(Number(new URL(server.origin).port), '127.0.0.1', () => {
    socket.write(`${[...head, 'host: 127.0.0.1'].join('\r\n')}\r\n\r\n`)
    for (const part of body) socket.write(part)
    if (end) socket.end()
  })
  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk)
    const [headers, ...rest] = answer().split('\r\n\r\n')
    const length = /content-length: (?<length>\d+)/iu.exec(headers!)?.groups?.length
    if (length !== undefined && rest.length > 0 && Buffer.byteLength(rest.join('\r\n\r\n')) >= Number(length)) {
      socket.destroy()
      resolve(answer())
    }
  })
  /* The server may close while the rest of the body is still being written. */
  socket.on('error', () => resolve(answer()))
  socket.on('close', () => resolve(answer()))
  socket.setTimeout(10_000, () => {
    socket.destroy()
    reject(new Error(`нет ответа: ${answer()}`))
  })
  return promise
}

const chunked = (parts: readonly Uint8Array[]): Uint8Array[] => [
  ...parts.map((part) => Buffer.concat([Buffer.from(`${part.length.toString(16)}\r\n`), part, Buffer.from('\r\n')])),
  Buffer.from('0\r\n\r\n'),
]

const counted = async (origin = server.origin): Promise<{ queries: number; pictures: number }> =>
  (await fetch(`${origin}/api/counted`)).json()

const IMMUTABLE = 'max-age=31536000, immutable'
const NO_HASH = `/api/avatars/${'0'.repeat(64)}.webp`

describe('routes', () => {
  test('a guest is refused on every route, and no refusal is cached', async () => {
    const routes = [
      ['GET', NO_HASH],
      ['GET', NO_HASH.replace('.webp', '-96.webp')],
      ['GET', '/api/avatars/nothing.png'],
      ['HEAD', NO_HASH],
      ['PUT', '/api/avatars/mine'],
      ['DELETE', '/api/avatars/mine'],
      ['PUT', '/api/avatars/of/anna'],
      ['DELETE', '/api/avatars/of/anna'],
    ] as const

    const answers = await Promise.all(
      routes.map(async ([method, path]) => {
        const response = await call(undefined, method, path)
        const cache = method === 'GET' ? ` ${String(response.headers.get('cache-control'))}` : ''
        return `${method} ${path} ${String(response.status)}${cache}`
      }),
    )

    expect(answers).toEqual(
      routes.map(([method, path]) => `${method} ${path} 401${method === 'GET' ? ' no-store' : ''}`),
    )
  })

  test('a picture goes up and its two copies come back: private, immutable, turned, without the place of the shot', async () => {
    const photo = withExif(await photoJpeg(600, 900), 6, 'PLACE-OF-THE-SHOT')

    const image = await savedOf(await upload(who('anna'), photo, 'image/jpeg'))

    expect(await columnOf('people', 'anna')).toBe(image)
    expect([...(await database.client`select owner from signals`)]).toEqual([{ owner: 'anna' }])
    /* Anybody signed in sees it. */
    const large = await call(who('boris'), 'GET', image)
    const bytes = await large.clone().bytes()
    expect(
      Object.fromEntries(
        ['content-type', 'cache-control', 'x-content-type-options', 'content-length', 'set-cookie'].map((name) => [
          name,
          large.headers.get(name),
        ]),
      ),
    ).toEqual({
      'content-type': 'image/webp',
      'cache-control': `private, ${IMMUTABLE}`,
      'x-content-type-options': 'nosniff',
      'content-length': String(bytes.length),
      'set-cookie': null,
    })
    expect(await sizeOf(large)).toBe('webp 768x512')
    expect(Buffer.from(bytes).includes('PLACE-OF-THE-SHOT')).toBe(false)
    expect(await sizeOf(await call(who('boris'), 'GET', avatarAt(image, 32)!))).toBe('webp 144x96')

    const head = await call(who('boris'), 'HEAD', image)
    expect([head.status, head.headers.get('content-length'), (await head.bytes()).length]).toEqual([
      200,
      String(bytes.length),
      0,
    ])
    /* An address that never changes needs no asking again. */
    expect((await call(who('boris'), 'GET', image, { headers: { 'if-none-match': '*' } })).status).toBe(200)
  })

  test('a public owner’s picture is a guest’s too, until no public owner has it', async () => {
    const image = await savedOf(await upload(who('boss'), colour(1), 'image/png', '/api/avatars/of/salon%3A1'))
    expect(await columnOf('salons', '1')).toBe(image)

    for (const path of [image, avatarAt(image, 24)!]) {
      const seen = await call(undefined, 'GET', path)
      expect([seen.status, seen.headers.get('cache-control')]).toEqual([200, `public, ${IMMUTABLE}`])
    }
    expect((await call(undefined, 'HEAD', image)).status).toBe(200)

    const removed = await call(who('boss'), 'DELETE', '/api/avatars/of/salon%3A1')
    expect([removed.status, await removed.json()]).toEqual([200, { image: null }])
    expect(await columnOf('salons', '1')).toBeNull()
    /* The large copy is not kept in memory: what a guest may see is asked anew. An open tab of the signed-in gets it for a day more. */
    expect((await call(undefined, 'GET', image)).status).toBe(401)
    expect((await call(who('anna'), 'GET', image)).status).toBe(200)
  })

  test('the cookie of a renewed session goes out with a private picture, never with a public one', async () => {
    const shared = await savedOf(await upload(who('boss'), colour(2), 'image/png', '/api/avatars/of/salon%3A1'))
    const own = await savedOf(await upload(who('anna'), colour(3)))
    const renewing = `${who('anna')}; renew=1`

    expect((await call(renewing, 'GET', own)).headers.get('set-cookie')).toBe('renewed=1; Path=/')
    expect((await call(`${who('anna')}; renew=1`, 'GET', shared)).headers.get('set-cookie')).toBeNull()
  })

  test('somebody else’s picture needs `mayEdit`, and an owner that is not there keeps nothing', async () => {
    const forbidden: [number, string] = [403, 'Менять это фото вам нельзя']
    expect(await messageOf(await upload(who('anna'), colour(4), 'image/png', '/api/avatars/of/boris'))).toEqual(
      forbidden,
    )
    expect(await messageOf(await call(who('anna'), 'DELETE', '/api/avatars/of/boris'))).toEqual(forbidden)
    expect([await columnOf('people', 'boris'), await imagesKept()]).toEqual([null, 0])

    const image = await savedOf(await upload(who('boss'), colour(4), 'image/png', '/api/avatars/of/boris'))
    expect(await columnOf('people', 'boris')).toBe(image)

    for (const owner of ['ghost', encodeURIComponent('салон № 5/6'), encodeURIComponent('salon:77')]) {
      const response = await upload(who('boss'), colour(5), 'image/png', `/api/avatars/of/${owner}`)
      expect(await messageOf(response)).toEqual([404, 'Менять фото не у кого: запись удалена'])
    }
    expect(await imagesKept()).toBe(1)
    const [row] = await database.client`select count(*)::int as n from nuxt_stack_avatars.owners`
    expect(row!.n).toBe(1)
    /* An owner is any text, and comes decoded. */
    const odd = 'Отдел 5/6: «склад» №1'
    await database.client`insert into people (id) values (${odd})`
    const at = `/api/avatars/of/${encodeURIComponent(odd)}`
    const moved = await savedOf(await upload(who('boss'), colour(5), 'image/png', at))
    expect(await columnOf('people', odd)).toBe(moved)
    /* A character Postgres does not store, and a broken escape: refusals, not failures. */
    expect((await upload(who('boss'), colour(5), 'image/png', '/api/avatars/of/a%00b')).status).toBe(400)
    expect((await upload(who('boss'), colour(5), 'image/png', '/api/avatars/of/%E0%A4')).status).toBeLessThan(500)
  })

  test('in an «enter as» visit nothing is changed, and pictures are seen', async () => {
    const image = await savedOf(await upload(who('boris'), colour(6)))
    const visit = `${who('boris')}; visit=boss`

    const refused = await Promise.all([
      upload(visit, colour(7)),
      call(visit, 'DELETE', '/api/avatars/mine'),
      upload(`${who('boss')}; visit=anna`, colour(7), 'image/png', '/api/avatars/of/boris'),
      call(`${who('boss')}; visit=anna`, 'DELETE', '/api/avatars/of/boris'),
    ])

    for (const response of refused) expect(await messageOf(response)).toEqual([403, OWN_VISIT])
    expect(await columnOf('people', 'boris')).toBe(image)
    expect((await call(visit, 'GET', image)).status).toBe(200)
  })

  test('what is not a picture is refused in words, and nothing of it is kept', async () => {
    const jpeg = await photoJpeg(200, 200)
    const notOne = [415, 'Это не картинка: подойдут JPEG, PNG и WebP']
    const broken = [415, 'Картинку не прочитать: файл повреждён или это анимация']
    const attempts: [Uint8Array, string, unknown][] = [
      [Buffer.from('<html></html>'), 'image/png', notOne],
      [new Uint8Array(0), 'image/png', notOne],
      [colour(8), 'text/plain', notOne],
      [colour(8), 'image/gif', notOne],
      [blankPng(4097, 4097), 'image/png', [415, 'Картинка слишком большая: не больше 16 мегапикселей']],
      [await animatedWebp(), 'image/webp', broken],
      [jpeg.subarray(0, jpeg.length / 2), 'image/jpeg', broken],
    ]

    for (const [file, type, refusal] of attempts) {
      expect(await messageOf(await upload(who('anna'), file, type))).toEqual(refusal as [number, string])
    }
    expect([await columnOf('people', 'anna'), await imagesKept()]).toEqual([null, 0])
  })

  test('a body over the limit is refused in words before it is read whole', async () => {
    const tooLarge = /^HTTP\/1\.1 413 [\s\S]*Слишком большой файл: не больше 1 МБ/u
    const head = ['PUT /api/avatars/mine HTTP/1.1', `cookie: ${who('anna')}`, 'content-type: image/png']

    /* The length is declared and not one byte sent: the answer does not wait for them. */
    expect(await raw([...head, 'content-length: 50000000'])).toMatch(tooLarge)
    /* No length at all: read up to the limit and no further. */
    const parts = Array.from({ length: 24 }, () => new Uint8Array(65_536))
    expect(await raw([...head, 'transfer-encoding: chunked'], chunked(parts))).toMatch(tooLarge)

    /* Exactly the limit is taken: a picture with a tail. */
    const jpeg = await photoJpeg(100, 100)
    const full = Buffer.concat([jpeg, Buffer.alloc(UPLOAD_MAX_BYTES - jpeg.length)])
    expect((await upload(who('anna'), full, 'image/jpeg')).status).toBe(200)
    expect((await upload(who('anna'), Buffer.concat([full, Buffer.alloc(1)]), 'image/jpeg')).status).toBe(413)
  })

  test('a declared length that lies writes nothing and leaves the server up', async () => {
    const file = colour(9)
    const head = ['PUT /api/avatars/mine HTTP/1.1', `cookie: ${who('anna')}`, 'content-type: image/png']

    /* More declared than sent: the body never ends. */
    await raw([...head, 'content-length: 5000'], [file], { end: true })
    /* Less declared than sent: a cut picture, and the rest is no request. */
    expect(await raw([...head, 'content-length: 20'], [file])).toMatch(/^HTTP\/1\.1 415 /u)

    /* Neither a length nor chunks: a request without a body. */
    expect(await raw(head)).toMatch(/^HTTP\/1\.1 415 /u)

    expect([await columnOf('people', 'anna'), await imagesKept()]).toEqual([null, 0])
    expect((await upload(who('anna'), file)).status).toBe(200)
  })

  test('many writes of one person at once leave the column and the tables agreeing', async () => {
    const cookie = who('anna')
    const answers = await Promise.all([
      ...[10, 11, 12, 13, 14, 15].map((red) => upload(cookie, colour(red))),
      call(cookie, 'DELETE', '/api/avatars/mine'),
      call(cookie, 'DELETE', '/api/avatars/mine'),
    ])

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200))
    const [row] = await database.client`
      select p.image, '/api/avatars/' || o.hash || '.webp' as held,
        (select count(*)::int from nuxt_stack_avatars.images i where (i.dropped_at is null) <> (i.hash = o.hash)) as wrong
      from people p join nuxt_stack_avatars.owners o on o.owner = p.id where p.id = 'anna'`
    expect(row!.image).toBe(row!.held)
    expect(row!.image === null ? 0 : row!.wrong).toBe(0)
  })
})

describe('failures', () => {
  test('refusals are not reported, a failure of the database is, without the words of the query, and nothing keeps it', async () => {
    const image = await savedOf(await upload(who('anna'), colour(20)))
    const hash = image.slice('/api/avatars/'.length, -'.webp'.length)

    const odd = [
      `/api/avatars/${hash.toUpperCase()}.webp`,
      `/api/avatars/${hash}-97.webp`,
      `/api/avatars/${hash}.png`,
      `/api/avatars/${hash}`,
      '/api/avatars/mine',
      '/api/avatars/%2e%2e%2f',
      '/api/avatars',
      NO_HASH,
    ]
    for (const path of odd) {
      const response = await call(who('anna'), 'GET', path)
      expect([path, response.status]).toEqual([path, 404])
    }
    expect((await call(who('anna'), 'GET', NO_HASH)).headers.get('cache-control')).toBe('no-store')
    expect(await raw([`GET /api/avatars/../ HTTP/1.1`, `cookie: ${who('anna')}`])).toMatch(/^HTTP\/1\.1 404 /u)
    await upload(who('anna'), Buffer.from('text'))
    await upload(who('anna'), Buffer.alloc(UPLOAD_MAX_BYTES + 1))
    await upload(who('anna'), colour(21), 'image/png', '/api/avatars/of/boris')

    await database.client`alter table nuxt_stack_avatars.images rename to images_gone`
    const seen = server.output().length
    try {
      const read = await call(who('anna'), 'GET', image)
      expect([read.status, read.headers.get('cache-control')]).toEqual([500, 'no-store'])
      expect((await upload(who('anna'), colour(22))).status).toBe(500)
    } finally {
      await database.client`alter table nuxt_stack_avatars.images_gone rename to images`
    }
    await server.printed(
      /avatars: запрос к базе не выполнен \(42P01\)[\s\S]*avatars: запрос к базе не выполнен \(42P01\)/u,
    )
    expect(server.output().slice(seen)).not.toMatch(/RIFF|WEBP|\\x[\da-f]{16}/u)
    expect((await call(who('anna'), 'GET', image)).status).toBe(200)

    /* Events go out in order: what the refusals before would have sent is here by now too, those of earlier tests included. */
    const failure = 'avatars: запрос к базе не выполнен (42P01)'
    await until('both failures in Sentry', async () =>
      sentry.envelopes.filter((envelope) => envelope.includes(failure)).length >= 2 ? true : undefined,
    )
    const reported = sentry
      .takeEvents()
      .map((event) => event.exception?.values.map(({ value }) => value).join() ?? event.message)
    expect(reported).toEqual(reported.map(() => failure))
  })

  test('a session that cannot be read is a 503, and is asked again', async () => {
    const image = await savedOf(await upload(who('anna'), colour(23)))
    const cookie = who('anna')
    await database.client`alter table sessions rename to sessions_gone`
    try {
      const response = await call(cookie, 'GET', image)
      expect([response.status, response.headers.get('cache-control')]).toEqual([503, 'no-store'])
      expect(response.headers.get('retry-after')).toBe('5')
    } finally {
      await database.client`alter table sessions_gone rename to sessions`
    }
    expect((await call(cookie, 'GET', image)).status).toBe(200)
  })

  test('a sign-out is noticed within five seconds', async () => {
    const image = await savedOf(await upload(who('anna'), colour(24)))
    const cookie = who('boris')
    expect((await call(cookie, 'GET', image)).status).toBe(200)

    await database.client`delete from sessions where token = 'boris'`
    const signedOut = Date.now()
    /* The verdict just read is kept. */
    expect((await call(cookie, 'GET', image)).status).toBe(200)
    /* The clock is the built server's, in its own process: nothing here can move it. */
    await Bun.sleep(5_200)

    expect((await call(cookie, 'GET', image)).status).toBe(401)
    expect(Date.now() - signedOut).toBeLessThan(7_000)
  })
})

/** Fifty owners, each with a picture of its own, written as the project's code would. */
async function fiftyPictures(): Promise<string[]> {
  const people = pgTable('people', { id: text('id').primaryKey(), image: text('image') })
  const client = postgres(database.url, { max: 4, prepare: false, onnotice: () => {} })
  const db = drizzle({ client })
  const avatars = defineAvatars({
    db,
    save: (tx, owner, image) => tx.update(people).set({ image }).where(eq(people.id, owner)),
  })
  try {
    const images: string[] = []
    for (let number = 0; number < 50; number += 1) {
      const id = `p${String(number)}`
      await db.insert(people).values({ id })
      const file = await photoJpeg(200 + number, 200)
      const saved = await db.transaction((tx) => avatars.put(tx, id, file))
      images.push(saved!.image!)
    }
    return images
  } finally {
    await client.end()
  }
}

describe('cost', () => {
  test('fifty small pictures at once on a cold pod are one session read and a query or two, then none', async () => {
    const images = await fiftyPictures()
    const [bytes] = await database.client`
      select avg(octet_length(small))::int as small, avg(octet_length(large))::int as large from nuxt_stack_avatars.images`
    const pod = await startServer(dir, podEnv())
    try {
      /* The first connection to the database is opened by a request of its own. */
      await fetch(pod.origin + NO_HASH)
      const cookie = who('anna')
      const view = async () => {
        const before = await counted(pod.origin)
        const started = performance.now()
        const answers = await Promise.all(
          images.map(async (image) => {
            const response = await fetch(pod.origin + avatarAt(image, 32)!, { headers: { cookie } })
            await response.arrayBuffer()
            return response.status
          }),
        )
        const ms = performance.now() - started
        expect(answers).toEqual(images.map(() => 200))
        return { queries: (await counted(pod.origin)).queries - before.queries, ms: Math.round(ms) }
      }

      const cold = await view()
      const warm = await view()

      process.stdout.write(
        `50 small pictures: cold ${String(cold.queries)} queries ${String(cold.ms)} ms, warm ${String(warm.queries)} queries ${String(warm.ms)} ms; a copy ${String(bytes!.small)} B small, ${String(bytes!.large)} B large\n`,
      )
      expect(cold.queries).toBeLessThanOrEqual(4)
      expect(warm.queries).toBe(0)
    } finally {
      pod.kill('SIGKILL')
      await pod.exited
    }
  })

  test('ten large uploads at once are worked on two at a time', async () => {
    const pod = spawnServer(dir, { ...podEnv(), SENTRY_DISABLED: '1' })
    try {
      const origin = await listeningUrl(pod)
      const peak = async (): Promise<number> => {
        const status = await Bun.file(`/proc/${String(pod.pid)}/status`).text()
        return Math.round(Number(/VmHWM:\s+(?<kb>\d+)/u.exec(status)!.groups!.kb) / 1024)
      }
      const send = async (file: Uint8Array): Promise<number> => {
        const response = await fetch(`${origin}/api/avatars/mine`, {
          method: 'PUT',
          headers: { cookie: who('anna'), 'content-type': 'image/webp' },
          body: new Uint8Array(file),
        })
        return response.status
      }
      expect(await send(await new Bun.Image(colour(30)).webp().bytes())).toBe(200)
      const large = await new Bun.Image(blankPng(4096, 4096)).webp({ lossless: true }).bytes()
      const before = await peak()

      const started = performance.now()
      const answers = await Promise.all(Array.from({ length: 10 }, () => send(large)))
      const ms = Math.round(performance.now() - started)
      const after = await peak()

      process.stdout.write(
        `ten uploads of 16 MP: ${String(ms)} ms, peak of the pod ${String(before)} → ${String(after)} MB\n`,
      )
      expect(answers).toEqual(answers.map(() => 200))
      expect(after - before).toBeLessThan(450)
    } finally {
      pod.kill('SIGKILL')
      await pod.exited
    }
  })

  test('a server whose database is not there starts, and asks it nothing', async () => {
    let connections = 0
    const silent = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open() {
          connections += 1
        },
        data() {},
      },
    })
    const pod = await startServer(dir, {
      ...podEnv(),
      POSTGRES_URL: `postgres://u:p@127.0.0.1:${String(silent.port)}/none`,
    })
    try {
      /* Nothing to wait for: the server says it listens, and whatever it asks at its start would be asked by now, in its own process. */
      await Bun.sleep(500)
      expect(connections).toBe(0)
    } finally {
      pod.kill('SIGKILL')
      await pod.exited
      silent.stop(true)
    }
  })
})

test('a dev server has the routes too, and asks the database nothing until it is asked', async () => {
  const pod = await startDev(dir, { env: podEnv() })
  try {
    const cookie = who('anna')
    const before = await counted(pod.origin)
    const response = await fetch(`${pod.origin}/api/avatars/mine`, {
      method: 'PUT',
      headers: { cookie, 'content-type': 'image/png' },
      body: new Uint8Array(colour(40)),
    })
    const image = await savedOf(response)

    expect(before.queries).toBe(0)
    expect((await fetch(pod.origin + image, { headers: { cookie } })).status).toBe(200)
  } finally {
    pod.kill('SIGKILL')
    await pod.exited
  }
})

describe.each(engines)('in $name', ({ launch }) => {
  test('a cut of the tab goes up, and the browser keeps what it got', async () => {
    const browser = await launch()
    try {
      const context = await browser.newContext()
      await context.addCookies([{ name: 'user', value: 'anna', url: server.origin }])
      const page = await context.newPage()
      await page.goto(server.origin)

      const sent = await page.evaluate(async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 640
        canvas.height = 640
        const draw = canvas.getContext('2d')!
        draw.fillStyle = '#0e7c8c'
        draw.fillRect(0, 0, 640, 640)
        /* A browser that cannot write WebP answers with a PNG and says so. */
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!), 'image/webp', 0.9))
        const response = await fetch('/api/avatars/mine', {
          method: 'PUT',
          headers: { 'content-type': blob.type },
          body: blob,
        })
        return { status: response.status, image: ((await response.json()) as { image: string }).image }
      })
      expect(sent.status).toBe(200)

      const addresses = [sent.image, avatarAt(sent.image, 32)!]
      const shown = () =>
        page.evaluate(
          (paths) =>
            Promise.all(
              paths.map(
                (path) =>
                  new Promise<number>((resolve) => {
                    const image = new Image()
                    image.addEventListener('load', () => resolve(image.naturalWidth))
                    image.addEventListener('error', () => resolve(0))
                    image.src = path
                    document.body.append(image)
                  }),
              ),
            ),
          addresses,
        )

      expect(await shown()).toEqual([512, 96])
      const asked = (await counted()).pictures
      await page.goto(server.origin)
      expect(await shown()).toEqual([512, 96])
      expect((await counted()).pictures).toBe(asked)

      const guest = await (await browser.newContext()).newPage()
      await guest.goto(server.origin)
      expect(await guest.evaluate((path) => fetch(path).then((response) => response.status), addresses[0]!)).toBe(401)
    } finally {
      await browser.close()
    }
  })
})
