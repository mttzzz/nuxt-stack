/* A RECORDING IS READ by a machine outside some minutes after it is sent. While one is still unread in a young message, the list that shows
   it asks again now and then, quietly: nobody asked for these reads, so neither the page nor a `watchSession` speaks of their failure. */

import { onScopeDispose } from 'vue'

import { rememberSaid } from '../errors/said.ts'
import type { VoiceFile, VoiceMessage } from './types.ts'

/* A machine that has not read it in this time is not waited for. */
const YOUNG_MS = 10 * 60_000
const ASK_MS = 10_000

/** `at`: when the message or the reply that carries the file was sent. */
export const isAwaited = ({ recording }: VoiceFile, at: string): boolean =>
  recording !== undefined &&
  recording.transcript === null &&
  recording.isUnreadable !== true &&
  Date.now() - Date.parse(at) < YOUNG_MS

/** Asks for the messages that wait, while there are any and the tab is in sight. */
export function useTranscripts(
  messages: () => readonly VoiceMessage[],
  read: (waiting: VoiceMessage[]) => Promise<unknown>,
): void {
  const timer = setInterval(() => {
    if (document.visibilityState !== 'visible') return
    const waiting = messages().filter((message) =>
      [message, ...message.replies].some(({ files, at }) => files.some((file) => isAwaited(file, at))),
    )
    if (waiting.length > 0) read(waiting).catch(rememberSaid)
  }, ASK_MS)
  onScopeDispose(() => clearInterval(timer))
}
