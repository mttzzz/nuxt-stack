/* WHAT A FILE MAY BE, for the server and the command in the pod alike. No imports: the command takes it into its one file. */

/* The essence of a type and at most the codecs of a media one. Anything else in the value could be read by a browser as another type: with a
   comma, the last of them wins. */
const PLAIN_TYPE = /^(?<essence>[a-z]+\/[\w.+-]+)(?:\s*;\s*codecs=(?:[\w.-]+|"[\w., -]*"))?$/u
const RECORDINGS: ReadonlySet<string> = new Set(['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'])
/* What a browser shows without running anything of the file's own: no SVG, no HTML, nothing of XML. */
const INLINE: ReadonlySet<string> = new Set([
  ...RECORDINGS,
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
])

const essenceOf = (type: string): string | undefined => PLAIN_TYPE.exec(type)?.groups?.essence

/** Whether a file of this type may be a voice recording. */
export const isRecordingType = (type: string): boolean => RECORDINGS.has(essenceOf(type) ?? '')

/** The `Content-Disposition` of a signed address: pictures, video, sound and PDF open, the rest is only downloaded. */
export function dispositionOf(name: string, type: string): string {
  const encoded = encodeURIComponent(name).replaceAll(
    /['()*]/gu,
    (char) => `%${char.codePointAt(0)!.toString(16).toUpperCase()}`,
  )
  return `${INLINE.has(essenceOf(type) ?? '') ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`
}
