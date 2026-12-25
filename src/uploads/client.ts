/* ЗАГРУЗКА ИЗ БРАУЗЕРА: билет у своей ручки, файл — прямо в хранилище, ключи — в запись. */

import { describeFailure, type Failure, type FailureKind } from '../errors/index.ts'
import { countWrite } from '../version/state.ts'
import { type FileFacts, fileTypeOf, type UploadTicket } from './rules.ts'

/* Хранилище, до которого не пускает сеть, чаще молчит, чем отказывает, и браузер ждал бы его минутами. */
const SILENCE_MS = 5_000

/* Хранилища, до которых дотянулся только сервер: следующим файлам этой вкладки пробовать их незачем. */
const unreachable = new Set<string>()

/* Загруженное, о записи чего ещё не известно: повтор с теми же файлами шлёт те же ключи, и сервер отвечает тем, что уже записал. */
const uploads = new WeakMap<File, Promise<string>>()

/* Отказ в том виде, в каком его читает `/errors`: `createFailureText` покажет `text`. */
function failureOf(
  file: File,
  kind: FailureKind,
  text = `Файл «${file.name}» не загрузился, попробуйте ещё раз`,
): Error & Failure {
  return Object.assign(new Error(text), {
    kind,
    text,
    isOutcomeUnknown: false,
    offline: !navigator.onLine,
    cause: undefined,
  })
}

interface PutOptions {
  headers: Record<string, string>
  onSent: (bytes: number) => void
  signal: AbortSignal | undefined
  /** Сколько ждать первого отправленного байта. */
  silenceMs?: number
}

/* XHR, а не `fetch`: отправленное считает только он. Тело — сам файл: браузер читает его с диска потоком. `Promise.withResolvers` нет в iOS
   до 17.4. */
function put(file: File, url: string, { headers, onSent, signal, silenceMs }: PutOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(failureOf(file, 'aborted'))
      return
    }
    const xhr = new XMLHttpRequest()
    /* Отказ хранилища — XML: вместо него придёт `null`. */
    xhr.responseType = 'json'
    const abort = () => xhr.abort()
    signal?.addEventListener('abort', abort)
    const silence = silenceMs === undefined ? undefined : setTimeout(abort, silenceMs)
    xhr.upload.addEventListener('progress', ({ loaded }) => {
      clearTimeout(silence)
      onSent(loaded)
    })
    xhr.addEventListener('loadend', () => {
      clearTimeout(silence)
      signal?.removeEventListener('abort', abort)
      const { status, response: data } = xhr
      if (status >= 200 && status < 300) resolve()
      else if (status === 0) reject(failureOf(file, signal?.aborted ? 'aborted' : 'network'))
      else {
        const { kind, text } = describeFailure({ status, data })
        reject(failureOf(file, kind, text))
      }
    })
    xhr.open('PUT', url)
    /* Ровно те, что закрепила подпись: с другими хранилище откажет. */
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.send(file)
  })
}

/* Прямо в хранилище, а не вышло — через сервер: он подпишет заново и назовёт причину словами. */
async function send(file: File, ticket: UploadTicket, options: Pick<PutOptions, 'onSent' | 'signal'>): Promise<void> {
  const { headers, relayUrl, uploadUrl } = ticket
  if (relayUrl === undefined) {
    await put(file, uploadUrl, { ...options, headers })
    return
  }
  const { origin } = new URL(uploadUrl)
  if (!unreachable.has(origin)) {
    try {
      await put(file, uploadUrl, { ...options, headers, silenceMs: SILENCE_MS })
      return
    } catch (error) {
      if (options.signal?.aborted) throw error
    }
  }
  await put(file, relayUrl, { ...options, headers })
  unreachable.add(origin)
}

export interface UploadOptions<Saved> {
  /** Билет у своей ручки: `(file) => $fetch('/api/deals/7/uploads', { method: 'POST', body: file })`. */
  ticket: (file: FileFacts) => Promise<UploadTicket>
  /** Запись: `(keys) => $fetch('/api/deals/7/files', { method: 'POST', body: { keys, title } })`. */
  save: (keys: string[]) => Promise<Saved>
  /** Общий процент; 100 — уже записано. */
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

/**
 * Грузит файлы по одному, чтобы на медленном канале каждый ехал во всю ширину, и записывает их. Не вышло — зовите снова с теми же файлами:
 * что уже доехало, второй раз не поедет, а записанное не запишется дважды.
 */
export function uploadFiles<Saved>(
  files: readonly File[],
  { ticket, save, onProgress, signal }: UploadOptions<Saved>,
): Promise<Saved> {
  return countWrite(async () => {
    const total = files.reduce((sum, { size }) => sum + size, 0)
    let shown = -1
    const show = (percent: number) => {
      if (percent !== shown) onProgress?.((shown = percent))
    }

    async function upload(file: File, before: number): Promise<string> {
      const issued = await ticket({ name: file.name, size: file.size, type: fileTypeOf(file) })
      await send(file, issued, { signal, onSent: (sent) => show(Math.floor(((before + sent) / total) * 99)) })
      return issued.key
    }

    const keys: string[] = []
    let before = 0
    for (const file of files) {
      let key = uploads.get(file)
      if (key === undefined) {
        key = upload(file, before)
        uploads.set(file, key)
        void key.catch(() => uploads.delete(file))
      }
      // oxlint-disable-next-line no-await-in-loop -- по одному намеренно
      keys.push(await key)
      before += file.size
    }

    const forget = () => {
      for (const file of files) uploads.delete(file)
    }
    try {
      const saved = await save(keys)
      forget()
      show(100)
      return saved
    } catch (error) {
      if (describeFailure(error).code === 'UPLOAD_NOT_FOUND') forget()
      throw error
    }
  })
}
