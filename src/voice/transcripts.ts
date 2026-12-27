/* A RECORDING IS READ by a machine outside some minutes after it is sent. While one is still unread in a young message, the list that
   shows it says so; the panel reads its messages again every few seconds and shows the words once they are there. */

import type { VoiceFile } from './types.ts'

/* A machine that has not read it in this time is not waited for. */
const YOUNG_MS = 10 * 60_000

/** `at`: when the message or the reply that carries the file was sent. */
export const isAwaited = ({ recording }: VoiceFile, at: string): boolean =>
  recording !== undefined &&
  recording.transcript === null &&
  recording.isUnreadable !== true &&
  Date.now() - Date.parse(at) < YOUNG_MS
