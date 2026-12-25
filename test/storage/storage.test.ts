import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import {
  createStorage,
  type Storage,
  type StorageConfig,
  StorageError,
  StorageObjectTooLargeError,
} from '../../src/storage/index.ts'
import { configOf, fakeS3, s3Error, stopServers } from './fake-s3.ts'

/* The storage's behavior on S3 responses. The real storage is in storage-live.test.ts. */

afterEach(stopServers)

const storageWith = (config: StorageConfig): Storage => createStorage(() => config, { acl: 'public-read' })

const ok =
  (body: string | null = null, headers: Record<string, string> = {}) =>
  () =>
    new Response(body, { headers })

describe('конфигурация', () => {
  const SPACES: StorageConfig = {
    doSpacesBucket: 'my-bucket',
    doSpacesUrl: 'fra1.digitaloceanspaces.com',
    doSpacesKey: 'key',
    doSpacesSecret: 'secret',
  }

  it('незаданные переменные названы при первой операции, а не при создании', async () => {
    const storage = storageWith({ ...SPACES, doSpacesKey: '', doSpacesSecret: undefined })

    await expect(storage.delete('a')).rejects.toThrow(
      /^хранилище не настроено: не заданы NUXT_DO_SPACES_KEY, NUXT_DO_SPACES_SECRET$/u,
    )
    expect(() => storage.presignRead('a')).toThrow('NUXT_DO_SPACES_KEY')
  })

  it('ошибка конфигурации не прячется за «временно недоступно»', async () => {
    const storage = createStorage(() => ({}), { acl: 'private', unavailable: () => new Error('временно недоступно') })

    await expect(storage.head('a')).rejects.toThrow('не заданы NUXT_DO_SPACES_BUCKET')
  })

  it('публичный адрес: DO Spaces — бакет в хосте по https, RustFS дорожки — в пути по http; ключи доступа не нужны', () => {
    const { doSpacesBucket, doSpacesUrl } = SPACES

    expect(storageWith({ doSpacesBucket, doSpacesUrl }).publicUrl('files/a.jpg')).toBe(
      'https://my-bucket.fra1.digitaloceanspaces.com/files/a.jpg',
    )
    /* Nitro puts the flag as a boolean, `process.env` as a string. */
    for (const flag of [true, 'true']) {
      const lane = { doSpacesBucket, doSpacesUrl: 'rustfs:9000', doSpacesForcePathStyle: flag }
      expect(storageWith(lane).publicUrl('files/a.jpg')).toBe('http://rustfs:9000/my-bucket/files/a.jpg')
    }
    expect(storageWith({ ...SPACES, doSpacesForcePathStyle: 'false' }).publicUrl('a')).toStartWith('https://')
  })

  it.each([
    [undefined, false],
    ['', false],
    ['dummy', false],
    ['my-bucket', true],
  ])('бакет %p: хранилище есть — %p', (doSpacesBucket, expected) => {
    expect(storageWith({ doSpacesBucket }).isConfigured()).toBe(expected)
  })

  it.each([
    ['files/0b7e/Акт 1 (копия)+&=@.pdf', 'files/0b7e/Акт 1 (копия)+&=@.pdf'],
    ['files/Счёт #5.pdf', 'files/Счёт %235.pdf'],
    ['files/50%.pdf', 'files/50%25.pdf'],
    ['files/%D0%90.pdf', 'files/%25D0%2590.pdf'],
    ['files/что?.pdf', 'files/что%3F.pdf'],
    [String.raw`files/a\b.pdf`, 'files/a%5Cb.pdf'],
  ])('адрес ключа %s ведёт на него же', (key, path) => {
    const storage = storageWith(SPACES)
    const url = storage.publicUrl(key)

    expect(url).toBe(`https://my-bucket.fra1.digitaloceanspaces.com/${path}`)
    expect(storage.keyOf(url)).toBe(key)
  })

  it('ключ внутри каталога: свой файл — да; соседний каталог, похожее имя, чужой бакет и выход наверх — нет', () => {
    const storage = storageWith(SPACES)
    const mine = storage.publicUrl('avatars/7/a.png')

    expect(storage.keyUnder('avatars/7', mine)).toBe('avatars/7/a.png')
    expect(storage.keyUnder('avatars/7/', mine)).toBe('avatars/7/a.png')
    for (const url of [
      storage.publicUrl('avatars/8/a.png'),
      storage.publicUrl('avatars/70/a.png'),
      storage.publicUrl('avatars/7'),
      'https://my-bucket.fra1.digitaloceanspaces.com/avatars/7/../8/a.png',
      'https://my-bucket.fra1.digitaloceanspaces.com/avatars/7%2F..%2F8%2Fa.png',
      'https://other.fra1.digitaloceanspaces.com/avatars/7/a.png',
      '',
    ]) {
      expect(storage.keyUnder('avatars/7', url), url).toBeNull()
    }
    /* A forgotten id: an empty directory is not «the whole bucket». */
    expect(storage.keyUnder('', mine)).toBeNull()
  })

  it('ключ по публичному адресу: свой объект узнаётся в любой записи, чужой — никогда', () => {
    const storage = storageWith(SPACES)

    for (const url of [
      storage.publicUrl('files/Акт 1.pdf'),
      `${storage.publicUrl('files/Акт 1.pdf')}?v=2#page`,
      'https://my-bucket.fra1.digitaloceanspaces.com/files/%D0%90%D0%BA%D1%82%201.pdf',
      'https://my-bucket.fra1.digitaloceanspaces.com/other/../files/Акт 1.pdf',
    ]) {
      expect(storage.keyOf(url), url).toBe('files/Акт 1.pdf')
    }
    for (const url of [
      '',
      'files/a.pdf',
      'https://my-bucket.fra1.digitaloceanspaces.com/',
      'https://my-bucket.fra1.digitaloceanspaces.com.example.com/files/a.pdf',
      'https://other.fra1.digitaloceanspaces.com/files/a.pdf',
      'http://my-bucket.fra1.digitaloceanspaces.com/files/a.pdf',
      'https://my-bucket.fra1.digitaloceanspaces.com/files%2F..%2Fsecret',
      'https://my-bucket.fra1.digitaloceanspaces.com/%zz',
    ]) {
      expect(storage.keyOf(url), url).toBeNull()
    }
    expect(
      createStorage(() => configOf('rustfs:9000'), { acl: 'private' }).keyOf('http://rustfs:9000/other/a'),
    ).toBeNull()
  })
})

describe('повторы', () => {
  it('5xx проходит со следующей попытки', async () => {
    const { storage, requests } = fakeS3([s3Error(503, 'SlowDown'), ok()])

    await storage.delete('a')

    expect(requests).toHaveLength(2)
  })

  it('три сбоя подряд — отказ с кодом и статусом хранилища', async () => {
    const { storage, requests } = fakeS3([s3Error(503, 'SlowDown')])

    const error = await storage.delete('a').catch((caught: unknown) => caught)

    expect(requests).toHaveLength(3)
    expect(error).toBeInstanceOf(StorageError)
    expect(error).toMatchObject({ name: 'SlowDown', message: 'отказ SlowDown', status: 503 })
  })

  it('4xx не повторяется: ни ключ, ни политику бакета повтор не вылечит', async () => {
    const { storage, requests } = fakeS3([s3Error(403, 'AccessDenied')])

    await expect(storage.delete('a')).rejects.toMatchObject({ name: 'AccessDenied', status: 403 })
    expect(requests).toHaveLength(1)
  })

  it('хранилище не отвечает: вызывающий получает свою ошибку, исходная — в ней', async () => {
    const storage = createStorage(() => configOf('127.0.0.1:1'), {
      acl: 'public-read',
      unavailable: (cause) => new Error('хранилище временно недоступно', { cause }),
    })

    const error = await storage.head('a').catch((caught: unknown) => caught)

    expect(error).toMatchObject({ message: 'хранилище временно недоступно', cause: { code: 'ECONNREFUSED' } })
  })

  it('ответил не S3, а прокси перед ним: имя операции и начало тела', async () => {
    const { storage } = fakeS3([() => new Response('x'.repeat(600), { status: 403 })])

    const error = await storage.delete('a').catch((caught: unknown) => caught)

    expect(error).toMatchObject({ name: 'DeleteObject', message: 'x'.repeat(500) })
  })
})

describe('head', () => {
  it('размер, тип, сжатие и дата', async () => {
    const headers = { 'content-type': 'image/jpeg', 'last-modified': 'Wed, 25 Nov 2026 10:00:00 GMT' }
    const { storage } = fakeS3([ok('1234', headers), ok('1234', { ...headers, 'content-encoding': 'br' })])
    const stored = { size: 4, contentType: 'image/jpeg', lastModified: new Date('2026-11-25T10:00:00Z') }

    expect(await storage.head('a')).toEqual({ ...stored, contentEncoding: null })
    expect(await storage.head('a')).toEqual({ ...stored, contentEncoding: 'br' })
  })

  it('404 — объекта нет, 403 — сбой: «нет» и «не сумели узнать» не смешиваются', async () => {
    const missing = fakeS3([() => new Response(null, { status: 404 })])
    const denied = fakeS3([() => new Response(null, { status: 403 })])

    expect(await missing.storage.head('a')).toBeNull()
    await expect(denied.storage.head('a')).rejects.toMatchObject({ name: 'HeadObject', status: 403 })
  })
})

describe('read', () => {
  it('объект в пределах потолка — байты целиком', async () => {
    const { storage } = fakeS3([ok('абв')])

    expect((await storage.read('a', 6))?.toString()).toBe('абв')
  })

  it('объекта нет — null; нет самого бакета — ошибка: это настройка, а не пропавший файл', async () => {
    const missing = fakeS3([s3Error(404, 'NoSuchKey')])
    const wrongBucket = fakeS3([s3Error(404, 'NoSuchBucket')])

    expect(await missing.storage.read('a', 10)).toBeNull()
    await expect(wrongBucket.storage.read('a', 10)).rejects.toMatchObject({ name: 'NoSuchBucket' })
  })

  it('объект больше потолка — своя ошибка без повтора и без обёртки', async () => {
    const { storage, requests } = fakeS3([ok('12345')], { unavailable: () => new Error('временно недоступно') })

    await expect(storage.read('a', 4)).rejects.toBeInstanceOf(StorageObjectTooLargeError)
    expect(requests).toHaveLength(1)
  })

  /* A ceiling checked after reading is useless: the object is already in memory. */
  it('без Content-Length потолок обрывает загрузку на ходу', async () => {
    let sent = 0
    const cancelled = Promise.withResolvers<void>()
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            sent += 1
            await Bun.sleep(1)
            controller.enqueue(new Uint8Array(1_024))
          },
          cancel: () => cancelled.resolve(),
        }),
      )
    const { storage } = fakeS3([endless])

    await expect(storage.read('a', 10_000)).rejects.toBeInstanceOf(StorageObjectTooLargeError)
    await cancelled.promise
    expect(sent).toBeLessThan(1_000)
  })
})

describe('touch и deleteMany', () => {
  it('копия, сорвавшаяся посреди работы, приходит с 200 и ошибкой в теле — это отказ', async () => {
    const { storage } = fakeS3([s3Error(200, 'InternalError')])

    await expect(storage.touch({ key: 'a', contentType: 'text/css', cacheControl: 'no-cache' })).rejects.toMatchObject({
      name: 'InternalError',
    })
  })

  it('отказ на одном ключе не оставляет остальные, а разом идёт не больше 16 запросов', async () => {
    let running = 0
    let peak = 0
    const deleted: string[] = []
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        running += 1
        peak = Math.max(peak, running)
        await Bun.sleep(2)
        running -= 1
        const key = new URL(request.url).pathname.slice('/my-bucket/'.length)
        if (key.endsWith('0')) return s3Error(403, 'AccessDenied')()
        deleted.push(key)
        return new Response(null, { status: 204 })
      },
    })
    const storage = createStorage(() => configOf(`127.0.0.1:${String(server.port)}`), { acl: 'public-read' })
    const keys = Array.from({ length: 50 }, (_, index) => `k${String(index)}`)

    const error = await storage.deleteMany(keys).catch((caught: unknown) => caught)
    await server.stop(true)

    expect(deleted).toHaveLength(45)
    expect(error).toBeInstanceOf(AggregateError)
    expect(error).toHaveProperty(
      'message',
      'удаление объектов: не удалось 5 из 50, первая причина — отказ AccessDenied',
    )
    expect(peak).toBe(16)
  })
})

describe('list', () => {
  /* Rotation deletes objects by age: an unreadable date taken as the year 1970 would wipe out a live file. */
  it('объект без даты или с нечитаемой датой — null, а не древний', async () => {
    const listing = spyOn(Bun.S3Client.prototype, 'list').mockResolvedValue({
      contents: [
        { key: 'a', lastModified: '2026-11-25T10:00:00.000Z' },
        { key: 'b' },
        { key: 'c', lastModified: 'не дата' },
      ],
      isTruncated: true,
      nextContinuationToken: 'page-2',
    })
    try {
      const storage = createStorage(() => configOf('rustfs:9000'), { acl: 'public-read' })

      expect(await storage.list({ prefix: '' })).toEqual({
        objects: [
          { key: 'a', lastModified: new Date('2026-11-25T10:00:00Z') },
          { key: 'b', lastModified: null },
          { key: 'c', lastModified: null },
        ],
        next: 'page-2',
      })
    } finally {
      listing.mockRestore()
    }
  })
})

describe('presignUpload', () => {
  const storage = createStorage(() => configOf('rustfs:9000'), { acl: 'private' })
  const file = { key: 'files/a', contentType: 'image/png', size: 4 }

  it('отдаёт ссылку на 15 минут и ровно те заголовки, которые закрепила подпись', () => {
    const ticket = storage.presignUpload(file)

    const url = new URL(ticket.uploadUrl)
    expect(ticket).toMatchObject({ key: 'files/a', headers: { 'Content-Type': 'image/png', 'x-amz-acl': 'private' } })
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host;x-amz-acl')
  })

  it.each([-1, 1.5, Number.NaN, 2 ** 53])('размер %p — TypeError: такого Content-Length браузер не пришлёт', (size) => {
    expect(() => storage.presignUpload({ ...file, size })).toThrow(TypeError)
  })

  it.each(['a\nb', 'a\u0000b', 'image/png\u009F'])('управляющий символ в типе %j — TypeError', (contentType) => {
    expect(() => storage.presignUpload({ ...file, contentType })).toThrow(TypeError)
  })
})
