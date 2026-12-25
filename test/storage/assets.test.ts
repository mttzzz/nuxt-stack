import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { createAssetRotation, planAssetUpload } from '../../src/storage/assets/index.ts'
import { createPatience } from '../../src/storage/assets/patience.ts'
import type { StorageAcl, StoragePage } from '../../src/storage/index.ts'

/* Cost of a mistake: a deleted live chunk means a white screen in tabs with old HTML, and a deleted user file cannot be recovered. */

interface Stored {
  body: string
  contentType: string
  contentEncoding?: string
  cacheControl?: string
  acl?: StorageAcl
  lastModified: Date | null
}

const daysAgo = (days: number): Date => new Date(Date.now() - days * 86_400_000)

type AssetStorage = Parameters<typeof createAssetRotation>[0]

/* An in-memory bucket with a listing of two records per page; a key from `broken` responds with a failure. */
function memoryBucket(initial: Record<string, Date | null> = {}, broken: string[] = [], bucket = 'my-bucket') {
  const objects = new Map<string, Stored>(
    Object.entries(initial).map(([key, lastModified]) => [key, { body: 'старое', contentType: 'x', lastModified }]),
  )
  let running = 0
  let peak = 0
  const request = async <T>(key: string, run: () => T): Promise<T> => {
    running += 1
    peak = Math.max(peak, running)
    await Bun.sleep(1)
    running -= 1
    if (broken.includes(key)) throw new Error('нет доступа')
    return run()
  }
  const storage: AssetStorage = {
    isConfigured: () => bucket !== 'dummy',
    head: (key) =>
      request(key, () => {
        const object = objects.get(key)
        if (object === undefined) return null
        return {
          size: 1,
          contentType: null,
          contentEncoding: object.contentEncoding ?? null,
          lastModified: object.lastModified,
        }
      }),
    put: ({ key, body, contentType = '', contentEncoding, cacheControl, acl }) =>
      request(key, () => {
        objects.set(key, {
          body: new TextDecoder().decode(body),
          contentType,
          contentEncoding,
          cacheControl,
          acl,
          lastModified: new Date(),
        })
        return key
      }),
    touch: ({ key, ...headers }) =>
      request(key, () => {
        objects.set(key, { body: objects.get(key)?.body ?? '', ...headers, lastModified: new Date() })
      }),
    list: async ({ prefix, after = '' }) => {
      const page = [...objects.keys()].filter((key) => key.startsWith(prefix) && key > after).toSorted()
      return {
        objects: page.slice(0, 2).map((key) => ({ key, lastModified: objects.get(key)?.lastModified ?? null })),
        next: page.length > 2 ? page[1] : undefined,
      }
    },
    deleteMany: async (keys) => {
      for (const key of keys) objects.delete(key)
    },
  }
  return { storage, objects, peak: () => peak }
}

let publicDir = ''

beforeEach(async () => {
  publicDir = await mkdtemp(join(tmpdir(), 'assets-'))
})
afterEach(() => rm(publicDir, { recursive: true, force: true }))

async function build(...files: string[]): Promise<void> {
  await Promise.all(
    files.map(async (file) => {
      await mkdir(join(publicDir, dirname(file)), { recursive: true })
      await writeFile(join(publicDir, file), file)
    }),
  )
}

/** This is how `fetch` in Bun reports that a name did not resolve. */
const noDns = (): Error =>
  Object.assign(new TypeError('getaddrinfo EAI_AGAIN my-bucket.example.com'), { code: 'EAI_AGAIN' })

const IMMUTABLE = 'public, max-age=31536000, immutable'

describe('publish', () => {
  it('заливает чанки и шрифты публичными, со своим типом и вечным кешем; манифест сборки не кешируется', async () => {
    await build('_nuxt/entry.js', '_nuxt/builds/latest.json', '_fonts/a.woff2')
    const { storage, objects } = memoryBucket({ '_nuxt/entry.js': daysAgo(1) })

    expect(await createAssetRotation(storage, { publicDir }).publish()).toEqual({ files: 3, bytes: 52 })

    expect(objects.get('_nuxt/entry.js')).toMatchObject({
      body: '_nuxt/entry.js',
      contentType: 'text/javascript',
      cacheControl: IMMUTABLE,
      acl: 'public-read',
    })
    expect(objects.get('_fonts/a.woff2')).toMatchObject({ contentType: 'font/woff2', cacheControl: IMMUTABLE })
    expect(objects.get('_nuxt/builds/latest.json')).toMatchObject({
      contentType: 'application/json',
      cacheControl: 'no-cache',
    })
  })

  it('рядом лежит сжатая копия — под именем файла едет она, с его типом и пометкой `br`; нет копии — сам файл', async () => {
    await build('_nuxt/entry.js', '_nuxt/entry.js.br', '_nuxt/entry.js.gz', '_nuxt/small.css', '_nuxt/small.css.gz')
    const { storage, objects } = memoryBucket()

    expect(await createAssetRotation(storage, { publicDir }).publish()).toEqual({ files: 2, bytes: 32 })

    expect(objects.get('_nuxt/entry.js')).toMatchObject({
      body: '_nuxt/entry.js.br',
      contentType: 'text/javascript',
      contentEncoding: 'br',
      cacheControl: IMMUTABLE,
      acl: 'public-read',
    })
    expect(objects.get('_nuxt/small.css')).toMatchObject({ body: '_nuxt/small.css', contentType: 'text/css' })
    expect(objects.get('_nuxt/small.css')?.contentEncoding).toBeUndefined()
  })

  /* A source map in a public bucket would expose all the sources: a build without Sentry upload keeps them in the directory. */
  it('карты исходников, сжатые копии и файлы вне префиксов в бакет не попадают', async () => {
    await build(
      '_nuxt/a.js.map',
      '_nuxt/a.js.map.br',
      '_nuxt/a.js.br',
      '_nuxt/a.css.gz',
      'favicon.svg',
      '_nuxt/sitemap.js',
    )
    const { storage, objects } = memoryBucket()

    await createAssetRotation(storage, { publicDir }).publish()

    expect([...objects.keys()]).toEqual(['_nuxt/sitemap.js'])
  })

  it('отказ хранилища — исключение: выкатка обязана остановиться', async () => {
    await build('_nuxt/a.js', '_nuxt/b.js')
    const { storage } = memoryBucket({}, ['_nuxt/b.js'])

    await expect(createAssetRotation(storage, { publicDir }).publish()).rejects.toThrow('нет доступа')
  })

  it('связи с хранилищем нет — заливка дожидается её, а не роняет выкатку', async () => {
    await build('_nuxt/a.js', '_nuxt/b.js')
    const { storage, objects } = memoryBucket()
    const info = spyOn(process.stdout, 'write').mockImplementation(() => true)
    let failures = 2
    const flaky: AssetStorage = {
      ...storage,
      put: (object) => {
        failures -= 1
        return failures >= 0 ? Promise.reject(noDns()) : storage.put(object)
      },
    }

    expect(await createAssetRotation(flaky, { publicDir }).publish()).toMatchObject({ files: 2 })
    expect(objects.size).toBe(2)
    expect(info.mock.calls.filter(([line]) => String(line).includes('нет связи с хранилищем'))).toHaveLength(1)
    info.mockRestore()
  })

  it('ожидание связи не вечное: срок вышел — ошибка как есть', async () => {
    let attempts = 0
    const operation = (): Promise<never> => {
      attempts += 1
      return Promise.reject(noDns())
    }
    await expect(createPatience(500)(operation)).rejects.toThrow('EAI_AGAIN')
    expect(attempts).toBe(1)
  })

  it('разом идёт не больше `concurrency` файлов, и доходят все', async () => {
    await build(...Array.from({ length: 20 }, (_, index) => `_nuxt/${String(index)}.js`))
    const { storage, objects, peak } = memoryBucket()

    await createAssetRotation(storage, { publicDir, concurrency: 5 }).publish()

    expect(objects.size).toBe(20)
    expect(peak()).toBe(5)
  })
})

describe('mark', () => {
  it('пропавший чанк возвращается, старше 15 дней — обновляется без заливки, свежий не трогается', async () => {
    await build('_nuxt/missing.js', '_nuxt/old.css', '_nuxt/fresh.js')
    const fresh = daysAgo(14)
    const { storage, objects } = memoryBucket({ '_nuxt/old.css': daysAgo(16), '_nuxt/fresh.js': fresh })

    expect(await createAssetRotation(storage, { publicDir }).mark()).toEqual({ put: 1, touched: 1, fresh: 1 })

    expect(objects.get('_nuxt/missing.js')).toMatchObject({ body: '_nuxt/missing.js', acl: 'public-read' })
    expect(objects.get('_nuxt/old.css')).toMatchObject({
      body: 'старое',
      contentType: 'text/css',
      cacheControl: IMMUTABLE,
      acl: 'public-read',
    })
    expect(objects.get('_nuxt/old.css')?.lastModified?.getTime()).toBeGreaterThan(daysAgo(1).getTime())
    expect(objects.get('_nuxt/fresh.js')?.lastModified).toBe(fresh)
  })

  /* For up to a month the bucket also holds files from rollouts that put no compressed copies.
     A mark that does not match the bytes means an unreadable chunk. */
  it('пропавший чанк возвращается сжатым, а обновлённый сохраняет то, чем лежит: и сжатый, и прежний', async () => {
    await build(...['missing', 'encoded', 'plain'].flatMap((name) => [`_nuxt/${name}.js`, `_nuxt/${name}.js.br`]))
    const { storage, objects } = memoryBucket({ '_nuxt/encoded.js': daysAgo(16), '_nuxt/plain.js': daysAgo(16) })
    objects.get('_nuxt/encoded.js')!.contentEncoding = 'br'

    expect(await createAssetRotation(storage, { publicDir }).mark()).toEqual({ put: 1, touched: 2, fresh: 0 })

    expect(objects.get('_nuxt/missing.js')).toMatchObject({ body: '_nuxt/missing.js.br', contentEncoding: 'br' })
    expect(objects.get('_nuxt/encoded.js')).toMatchObject({ contentEncoding: 'br', contentType: 'text/javascript' })
    expect(objects.get('_nuxt/plain.js')).toMatchObject({ body: 'старое', contentType: 'text/javascript' })
    expect(objects.get('_nuxt/plain.js')?.contentEncoding).toBeUndefined()
  })

  /* A swallowed failure would make the job successful, and the chunk would silently live on until deletion. */
  it('отказ на одном чанке: остальные обновлены, а проход заканчивается ошибкой с причиной', async () => {
    await build('_nuxt/a.js', '_nuxt/b.js', '_nuxt/c.js')
    const { storage, objects } = memoryBucket({}, ['_nuxt/b.js'])

    await expect(createAssetRotation(storage, { publicDir }).mark()).rejects.toThrow(
      'обновление чанков: не удалось 1 из 3, первая причина — нет доступа',
    )
    expect([...objects.keys()].toSorted()).toEqual(['_nuxt/a.js', '_nuxt/c.js'])
  })

  it('в каталоге нет чанков — ошибка, а не «обновлено 0»: живые файлы потом удалил бы sweep', async () => {
    await build('index.html', '_nuxt/entry.js.map')
    const { storage } = memoryBucket({ '_nuxt/entry.js': daysAgo(20) })

    await expect(createAssetRotation(storage, { publicDir }).mark()).rejects.toThrow('нет ни одного чанка')
  })
})

describe('sweep', () => {
  it('удаляет на всех страницах то, что старше 30 дней; живое, недатированное и чужое остаётся', async () => {
    const { storage, objects } = memoryBucket({
      '_fonts/dead.woff2': daysAgo(90),
      '_nuxt/1-dead.js': daysAgo(31),
      '_nuxt/2-live.js': daysAgo(29),
      '_nuxt/3-undated.js': null,
      '_nuxt/4-dead.js': daysAgo(400),
      'files/user.pdf': daysAgo(400),
    })

    expect(await createAssetRotation(storage).sweep()).toEqual({ scanned: 5, deleted: 3 })

    expect([...objects.keys()].toSorted()).toEqual(['_nuxt/2-live.js', '_nuxt/3-undated.js', 'files/user.pdf'])
  })

  it('чанк, который обновили посреди прохода, остаётся', async () => {
    const { storage, objects } = memoryBucket({ '_nuxt/back.js': daysAgo(31), '_nuxt/dead.js': daysAgo(31) })
    const list: AssetStorage['list'] = async (options) => {
      const page = await storage.list(options)
      if (objects.has('_nuxt/back.js'))
        await storage.touch({ key: '_nuxt/back.js', contentType: 'x', cacheControl: 'y' })
      return page
    }

    expect(await createAssetRotation({ ...storage, list }).sweep()).toEqual({ scanned: 2, deleted: 1 })
    expect([...objects.keys()]).toEqual(['_nuxt/back.js'])
  })

  it('листинг, не посмотревший на префикс, чужих файлов не удаляет', async () => {
    const { storage, objects } = memoryBucket({ 'files/user.pdf': daysAgo(400) })
    const list = async (): Promise<StoragePage> => ({
      objects: [...objects].map(([key, { lastModified }]) => ({ key, lastModified })),
    })

    await createAssetRotation({ ...storage, list }).sweep()

    expect(objects.has('files/user.pdf')).toBe(true)
  })
})

it('без хранилища mark и sweep пропускаются, ни одного запроса', async () => {
  const { storage, peak } = memoryBucket({}, [], 'dummy')
  const rotation = createAssetRotation(storage, { publicDir: '/нет/такого' })

  expect(await rotation.mark()).toEqual({ skipped: true })
  expect(await rotation.sweep()).toEqual({ skipped: true })
  expect(peak()).toBe(0)
})

it('незнакомое расширение — octet-stream, регистр расширения не важен', () => {
  expect(planAssetUpload('_nuxt/a.bin').contentType).toBe('application/octet-stream')
  expect(planAssetUpload('_nuxt/a').contentType).toBe('application/octet-stream')
  expect(planAssetUpload('_nuxt/a.JS').contentType).toBe('text/javascript')
})
