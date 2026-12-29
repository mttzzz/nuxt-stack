/* UPLOAD FROM THE BROWSER: a ticket from the project's endpoint, the file straight to the storage, the keys into the write. */

import { describeFailure, type Failure, type FailureKind } from '../errors/index.ts'
import { countWrite } from '../version/state.ts'
import { keptSaid, nowSaid } from '../words/index.ts'
import { say } from '../words/uploads/index.ts'
import type { FileFacts, UploadTicket } from './rules.ts'

/* A storage the network does not let through usually stays silent rather than refuses, and the browser would wait for minutes. */
const SILENCE_MS = 5_000

/* Storages only the server gets through to: the next files of this tab need not try them. */
const unreachable = new Set<string>()

/* Uploaded files not yet known to be written: a repeat sends the same keys, and the server answers with what it has already written. */
const uploads = new WeakMap<File, Promise<string>>()

/* A failure the way `/errors` reads it: `createFailureText` shows `text`. */
function failureOf({ name }: File, kind: FailureKind, answer?: string): Error & Failure {
  const { refusals } = say
  const text = keptSaid(() =>
    answer === undefined ? refusals.FILE_FAILED({ name }) : refusals.FILE_ANSWER({ name, text: nowSaid(answer) }),
  )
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
  /** How long to wait for the first byte to leave. */
  silenceMs?: number
}

/* XHR, not `fetch`: only it counts what has been sent. The body is the file itself, streamed from disk. iOS below 17.4 has no
   `Promise.withResolvers`. */
function put(file: File, url: string, { headers, onSent, signal, silenceMs }: PutOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(failureOf(file, 'aborted'))
      return
    }
    const xhr = new XMLHttpRequest()
    /* A storage refusal is XML: `null` arrives instead. */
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
    /* Exactly the ones the signature pins: the storage refuses others. */
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.send(file)
  })
}

/* Straight to the storage, and through the server when that fails: it signs anew and names the reason in words. */
async function send(file: File, ticket: UploadTicket, options: Pick<PutOptions, 'onSent' | 'signal'>): Promise<void> {
  const { headers, relayUrl, uploadUrl } = ticket
  if (relayUrl === undefined) {
    await put(file, uploadUrl, { ...options, headers })
    return
  }
  const { origin } = new URL(uploadUrl)
  let isCutOff = false
  if (!unreachable.has(origin)) {
    let hasSent = false
    const onSent = (bytes: number) => {
      hasSent ||= bytes > 0
      options.onSent(bytes)
    }
    try {
      await put(file, uploadUrl, { ...options, headers, onSent, silenceMs: SILENCE_MS })
      return
    } catch (error) {
      if (options.signal?.aborted) throw error
      /* Only no answer with nothing sent: a refusal, or a loss after the file left, says nothing about the next file. */
      isCutOff = !hasSent && describeFailure(error).kind === 'network'
    }
  }
  try {
    await put(file, relayUrl, { ...options, headers })
  } catch (error) {
    /* The server does not get it through either (its limit, say): the next attempt tries the storage again. */
    unreachable.delete(origin)
    throw error
  }
  if (isCutOff) unreachable.add(origin)
}

export interface UploadOptions<Saved> {
  /** The ticket from the project's endpoint: `(file) => $fetch('/api/deals/7/uploads', { method: 'POST', body: file })`. */
  ticket: (file: FileFacts) => Promise<UploadTicket>
  /** The write: `(keys) => $fetch('/api/deals/7/files', { method: 'POST', body: { keys, title } })`. */
  save: (keys: string[]) => Promise<Saved>
  /** Percent of the whole; 100 means written. */
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

/**
 * Uploads the files one by one, so that each gets the whole width of a slow link, and writes them. Failed — call again with the same files:
 * what has arrived does not travel twice, and what is written is not written twice. The same files may go elsewhere too: the write refuses
 * keys of another purpose or target, and the files travel again with tickets of their own.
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
      const issued = await ticket({ name: file.name, size: file.size, type: file.type })
      await send(file, issued, { signal, onSent: (sent) => show(Math.floor(((before + sent) / total) * 99)) })
      return issued.key
    }

    async function attempt(): Promise<Saved> {
      /* What a remembered upload was sent for, the client cannot tell; the write can. */
      const isReused = files.some((file) => uploads.has(file))
      const keys: string[] = []
      let before = 0
      for (const file of files) {
        let key = uploads.get(file)
        if (key === undefined) {
          key = upload(file, before)
          uploads.set(file, key)
          void key.catch(() => uploads.delete(file))
        }
        // oxlint-disable-next-line no-await-in-loop -- one at a time on purpose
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
        if (describeFailure(error).code !== 'UPLOAD_NOT_FOUND') throw error
        forget()
        /* Once: nothing is remembered now. */
        if (!isReused) throw error
        return attempt()
      }
    }

    return attempt()
  })
}
