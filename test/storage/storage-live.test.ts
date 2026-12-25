import { afterAll, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'

import { createAssetRotation } from '../../src/storage/assets/index.ts'
import {
  createStorage,
  type Storage,
  type StorageAcl,
  storageConfigFromEnv,
  StorageObjectTooLargeError,
  type UploadTicket,
} from '../../src/storage/index.ts'

/* The storage against a real S3, the lane's RustFS: that it accepts our signature and upholds what direct uploads,
   «Скачать» and chunk rotation rely on. */

const config = storageConfigFromEnv(JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON ?? '{}'))
const storageWith = (acl: StorageAcl): Storage => createStorage(() => config, { acl })
const storage = storageWith('public-read')

const prefix = `storage-live/${crypto.randomUUID()}/`
const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text)

afterAll(async () => {
  const { objects } = await storage.list({ prefix })
  await storage.deleteMany(objects.map(({ key }) => key))
})

async function browserPut(ticket: UploadTicket, body: Uint8Array<ArrayBuffer>, headers = {}): Promise<number> {
  const response = await fetch(ticket.uploadUrl, { method: 'PUT', headers: { ...ticket.headers, ...headers }, body })
  await response.arrayBuffer()
  return response.status
}

const anonymousGet = (key: string): Promise<Response> => fetch(storage.publicUrl(key))

describe('прямая загрузка браузером', () => {
  /* The ACL itself cannot be checked in the lane: its bucket is entirely open for reading by policy. */
  it.each(['public-read', 'private'] as const)('ACL %s: объект лёг с размером и типом из ссылки', async (acl) => {
    const key = `${prefix}upload/${acl}/Фото 1 (50% #2?).png`
    const body = bytes('png-bytes')
    const ticket = storageWith(acl).presignUpload({ key, contentType: 'image/png', size: body.byteLength })

    expect(await browserPut(ticket, body)).toBe(200)

    expect(await storage.head(key)).toMatchObject({ size: body.byteLength, contentType: 'image/png' })
    expect(new Uint8Array(await (await anonymousGet(key)).arrayBuffer())).toEqual(body)
  })

  it.each<[string, string, Record<string, string>]>([
    ['другой размер', '12345', {}],
    ['другой тип', '1234', { 'Content-Type': 'text/html' }],
    ['другой ACL', '1234', { 'x-amz-acl': 'private' }],
  ])('%s, чем в ссылке, — отказ, объекта нет', async (name, body, headers) => {
    const key = `${prefix}tampered/${name}`
    const ticket = storage.presignUpload({ key, contentType: 'image/png', size: 4 })

    const status = await browserPut(ticket, bytes(body), headers)

    expect(status).toBeGreaterThanOrEqual(400)
    expect(status).toBeLessThan(500)
    expect(await storage.head(key)).toBeNull()
  })

  it('чужой секрет — 403', async () => {
    const key = `${prefix}foreign`
    const foreign = createStorage(() => ({ ...config, doSpacesSecret: 'чужой' }), { acl: 'public-read' })

    expect(await browserPut(foreign.presignUpload({ key, contentType: 'image/png', size: 4 }), bytes('1234'))).toBe(403)
  })
})

describe('запись и чтение', () => {
  it('put: публичный адрес, inline с именем файла; двойные пробелы в заголовке подпись не ломают', async () => {
    const url = await storage.put({
      key: `${prefix}put/a.txt`,
      body: bytes('текст'),
      cacheControl: 'max-age=60,  public',
    })

    const response = await fetch(url)
    expect(response.headers.get('content-disposition')).toBe('inline; filename="a.txt"')
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('cache-control')).toBe('max-age=60, public')
    expect(await response.text()).toBe('текст')
  })

  it('read: в пределах потолка — байты, на байт больше — ошибка, нет объекта — null', async () => {
    const key = `${prefix}read`
    await storage.put({ key, body: new Uint8Array(1_000).fill(7) })

    expect((await storage.read(key, 1_000))?.byteLength).toBe(1_000)
    await expect(storage.read(key, 999)).rejects.toBeInstanceOf(StorageObjectTooLargeError)
    expect(await storage.read(`${key}-нет`, 1_000)).toBeNull()
  })

  it('ссылка «Скачать»: длинное русское имя файла возвращается дословно', async () => {
    const key = `${prefix}download.pdf`
    await storage.put({ key, body: bytes('pdf') })
    const contentDisposition = `attachment; filename*=UTF-8''${encodeURIComponent(`${'Акт приёмки (копия) '.repeat(8)}.pdf`)}`

    const response = await fetch(storage.presignRead(key, { contentDisposition }))

    expect(response.headers.get('content-disposition')).toBe(contentDisposition)
    expect(await response.text()).toBe('pdf')
  })

  it('touch: дата новее, байты прежние, а тип, Cache-Control и публичность не теряются', async () => {
    const key = `${prefix}_nuxt/a b.js`
    const headers = { contentType: 'text/javascript', cacheControl: 'public, max-age=31536000, immutable' }
    await storage.put({ key, body: bytes('js'), ...headers })
    const before = await storage.head(key)
    /* LastModified has one-second precision. */
    await Bun.sleep(1_100)

    await storage.touch({ key, ...headers })

    const after = await storage.head(key)
    expect(after?.lastModified?.getTime()).toBeGreaterThan(before?.lastModified?.getTime() ?? 0)
    const response = await anonymousGet(key)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(headers.contentType)
    expect(response.headers.get('cache-control')).toBe(headers.cacheControl)
    expect(await response.text()).toBe('js')
  })

  it('чанки: сжатый едет сжатым, читается и после выкатки, и после обновления отметки; прежний несжатый — тоже', async () => {
    const name = crypto.randomUUID()
    const text = `export const name = '${name}' // чанк\n`.repeat(100)
    const encoded = brotliCompressSync(text)
    const publicDir = await mkdtemp(join(tmpdir(), 'assets-live-'))
    const keys = { encoded: `_nuxt/${name}-encoded.js`, plain: `_nuxt/${name}-plain.js` }
    await mkdir(join(publicDir, '_nuxt'))
    await Bun.write(join(publicDir, keys.encoded), text)
    await Bun.write(join(publicDir, `${keys.encoded}.br`), encoded)
    await Bun.write(join(publicDir, keys.plain), text)
    /* A real bucket where everything was uploaded sixteen days ago. */
    const aged: Storage = {
      ...storage,
      async head(key) {
        const stored = await storage.head(key)
        return stored && { ...stored, lastModified: new Date(Date.now() - 16 * 86_400_000) }
      },
    }
    const check = async (): Promise<void> => {
      const contentType = 'text/javascript'
      const [first, second] = await Promise.all([storage.head(keys.encoded), storage.head(keys.plain)])
      expect(first).toMatchObject({ size: encoded.byteLength, contentType, contentEncoding: 'br' })
      expect(second).toMatchObject({ size: Buffer.byteLength(text), contentType, contentEncoding: null })
      for (const key of Object.values(keys)) expect(await (await anonymousGet(key)).text()).toBe(text)
    }
    try {
      await createAssetRotation(storage, { publicDir }).publish()
      await check()

      /* A copy appeared for a file that the previous rollout had uploaded as is. */
      await Bun.write(join(publicDir, `${keys.plain}.br`), encoded)
      expect(await createAssetRotation(aged, { publicDir }).mark()).toEqual({ put: 0, touched: 2, fresh: 0 })
      await check()
    } finally {
      await storage.deleteMany(Object.values(keys))
      await rm(publicDir, { recursive: true, force: true })
    }
  })

  it('list и deleteMany видят одно и то же; удаление отсутствующего ключа — не ошибка', async () => {
    const keys = ['x1', 'x2', 'x3'].map((name) => `${prefix}batch/${name}`)
    await Promise.all(keys.map((key) => storage.put({ key, body: bytes(key) })))

    const { objects, next } = await storage.list({ prefix: `${prefix}batch/` })
    expect(objects.map(({ key }) => key).toSorted()).toEqual(keys)
    expect(objects.every(({ lastModified }) => lastModified !== null)).toBe(true)
    expect(next).toBeUndefined()

    await storage.deleteMany([...keys, `${prefix}batch/нет такого`])

    expect((await storage.list({ prefix: `${prefix}batch/` })).objects).toEqual([])
  })
})
