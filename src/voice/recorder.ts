/* THE RECORDER of a voice message: one recording at a time, of the field and not of the panel, so it goes on while the person walks through
   the portal. It comes with the panel; the menu reads only `recording-state.ts`. The microphone is let go the moment the recording ends,
   whatever ends it, and what has been said is kept. */

import { hashKey, type QueryClient } from '@tanstack/vue-query'
import { shallowRef, triggerRef, watch } from 'vue'

import { isSignedIn, providedAccess } from '../access/client/store.ts'
import { voiceKeys } from './client.ts'
import type { Letter } from './draft.ts'
import { recording } from './recording-state.ts'
import { PEAKS_MAX, RECORDING_MAX_SECONDS, type VoiceRecording, type VoiceSummary } from './types.ts'

/* A secure page and a recorder: without them there is no button. */
export const canRecord = (): boolean =>
  window.isSecureContext &&
  typeof MediaRecorder !== 'undefined' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function'

/** Loudness of the running recording, ten a second, 0-100: the live wave. */
export const levels = shallowRef<number[]>([])
/** The letter whose recording waits for the browser to ask the person for the microphone. */
export const asking = shallowRef<Letter>()

const TICK_MS = 100
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4']

const DENIED = 'Доступ к микрофону запрещён. Разрешите его для этого сайта в настройках браузера.'
const MISSING = 'Микрофон не найден.'
const BUSY = 'Микрофон занят другой программой или не отвечает.'
const FAILED = 'Не получилось начать запись.'
const REFUSALS: Record<string, string> = {
  NotAllowedError: DENIED,
  SecurityError: DENIED,
  NotFoundError: MISSING,
  OverconstrainedError: MISSING,
  NotReadableError: BUSY,
  AbortError: BUSY,
}

/* Ends the running recording: `keep` puts it into the field, `words` say why it ended by itself. Settles with whether it is there now. */
let end: ((keep: boolean, words?: string) => Promise<boolean>) | undefined

/** Ends the recording and puts it into the field; `false` when nothing was recorded. */
export const finishRecording = (): Promise<boolean> => end?.(true) ?? Promise.resolve(false)
export const discardRecording = (): void => void end?.(false)

/* A sign-out ends the recording: the cache of the portal emptied or another person in it, or the session of `/access` gone. */
function watchSignOut(client: QueryClient, person: string | undefined, stop: () => void): () => void {
  const summary = hashKey(voiceKeys.summary)
  const unsubscribe = client.getQueryCache().subscribe(({ type, query }) => {
    if (query.queryHash !== summary) return
    if (type === 'removed' || client.getQueryData<VoiceSummary>(voiceKeys.summary)?.person !== person) stop()
  })
  const session = providedAccess()?.session
  const unwatch =
    session &&
    watch(session, (store) => {
      if (!store.isPending && !isSignedIn(store)) stop()
    })
  return () => {
    unsubscribe()
    unwatch?.()
  }
}

/* The loudest bucket of each of `PEAKS_MAX` parts of the recording. */
function shrink(values: readonly number[]): number[] {
  if (values.length <= PEAKS_MAX) return [...values]
  const at = (part: number): number => Math.floor((part * values.length) / PEAKS_MAX)
  return Array.from({ length: PEAKS_MAX }, (_, part) => Math.max(...values.slice(at(part), at(part + 1))))
}

/* The loudness now, 0-100; the square root lets speech, which is quiet, show. A browser that cannot measure gives a flat wave. */
function meterOf(stream: MediaStream): { read: () => number; close: () => void } {
  try {
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    /* About a tenth of a second: the whole time between two readings. */
    analyser.fftSize = 4096
    context.createMediaStreamSource(stream).connect(analyser)
    void context.resume()
    const samples = new Uint8Array(analyser.fftSize)
    return {
      read() {
        analyser.getByteTimeDomainData(samples)
        const peak = samples.reduce((loudest, sample) => Math.max(loudest, Math.abs(sample - 128)), 0)
        return Math.round(Math.sqrt(peak / 128) * 100)
      },
      close: () => void context.close(),
    }
  } catch {
    return { read: () => 0, close: () => {} }
  }
}

const two = (value: number): string => String(value).padStart(2, '0')

/* A name without `:`, which some systems refuse in a file name. */
function nameOf(type: string): string {
  const now = new Date()
  const stamp = `${two(now.getDate())}.${two(now.getMonth() + 1)} ${two(now.getHours())}-${two(now.getMinutes())}`
  return `Запись ${stamp}.${type.startsWith('audio/mp4') ? 'm4a' : 'webm'}`
}

export async function startRecording(letter: Letter, client: QueryClient, person: string | undefined): Promise<void> {
  if (end || asking.value) return
  letter.notice = undefined
  let isGone = false
  const forget = watchSignOut(client, person, () => {
    isGone = true
    void end?.(true)
  })
  asking.value = letter
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (error) {
    forget()
    letter.notice = (error instanceof Error ? REFUSALS[error.name] : undefined) ?? FAILED
    return
  } finally {
    asking.value = undefined
  }
  const tracks = stream.getTracks()
  const release = (): void => {
    for (const track of tracks) track.stop()
  }
  const chunks: Blob[] = []
  let recorder: MediaRecorder
  let stopped: Promise<void>
  try {
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    recorder = new MediaRecorder(stream, mimeType === undefined ? {} : { mimeType })
    recorder.addEventListener('dataavailable', ({ data }) => chunks.push(data))
    stopped = new Promise((resolve) => {
      recorder.addEventListener('stop', () => resolve(), { once: true })
    })
    if (isGone) throw new Error('signed out')
    /* In slices: what was said before a failure is already here. */
    recorder.start(1000)
  } catch {
    release()
    forget()
    letter.notice = isGone ? undefined : FAILED
    return
  }
  const meter = meterOf(stream)
  const startedAt = performance.now()
  const said = (): number => (performance.now() - startedAt) / 1000
  const timer = setInterval(() => {
    levels.value.push(meter.read())
    triggerRef(levels)
    const seconds = Math.floor(said())
    if (recording.value?.seconds !== seconds) recording.value = { seconds, letter }
    if (said() >= RECORDING_MAX_SECONDS) {
      void end?.(true, `Запись остановлена: ${RECORDING_MAX_SECONDS / 60} минут — это предел. Она приложена.`)
    }
  }, TICK_MS)

  let ending: Promise<boolean> | undefined
  end = (keep, words) => {
    if (ending) return ending
    clearInterval(timer)
    const seconds = Math.min(Math.max(1, Math.round(said())), RECORDING_MAX_SECONDS)
    const peaks = shrink(levels.value)
    if (recorder.state !== 'inactive') recorder.stop()
    release()
    meter.close()
    forget()
    ending = settle(keep ? { seconds, peaks } : undefined, words)
    return ending
  }
  /* What was said goes into the field once the recorder has handed over its last slice. */
  async function settle(kept: VoiceRecording | undefined, words: string | undefined): Promise<boolean> {
    await stopped
    end = undefined
    levels.value = []
    let told = words
    let isKept = false
    if (kept) {
      const type = recorder.mimeType || (chunks[0]?.type ?? '')
      const file = new File(chunks, nameOf(type), { type })
      if (file.size === 0) told = 'Записать не получилось: микрофон ничего не передал.'
      else {
        letter.files = [...letter.files, { file, recording: kept }]
        isKept = true
      }
    }
    if (told !== undefined) letter.notice = told
    recording.value = undefined
    return isKept
  }
  /* Unplugged, or taken back in the settings of the browser. */
  for (const track of tracks) {
    track.addEventListener('ended', () => void end?.(true, 'Микрофон отключился. Записанное сохранено.'))
  }
  recorder.addEventListener('error', () => void end?.(true, 'Запись прервалась. Записанное сохранено.'))
  /* It can stop on its own too; after our own stop there is nothing left to end. */
  void stopped.then(() => end?.(true))
  levels.value = []
  recording.value = { seconds: 0, letter }
}
