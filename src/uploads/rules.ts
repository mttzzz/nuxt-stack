/* THE RULE OF A FILE, one for the form and the server: the form checks a file before the upload, the server when it issues the ticket. No
   dependencies: it goes to the browser. */

import { say } from '../words/uploads/index.ts'

/** A file as the browser knows it: a `File` fits as it is. */
export interface FileFacts {
  name: string
  size: number
  type: string
}

/** A ticket: where the browser puts the file. The key goes back into the write. */
export interface UploadTicket {
  key: string
  uploadUrl: string
  headers: Record<string, string>
  /** The way through the server when the browser cannot reach the storage. */
  relayUrl?: string
}

/* A format under the name a person calls it: types and extensions. Only what the server recognizes by the first bytes (`./content.ts`). No SVG
   on purpose: it can carry a script. */
const FORMATS = {
  JPG: ['image/jpeg', '.jpg', '.jpeg'],
  PNG: ['image/png', '.png'],
  WebP: ['image/webp', '.webp'],
  GIF: ['image/gif', '.gif'],
  AVIF: ['image/avif', '.avif'],
  HEIC: ['image/heic', 'image/heif', '.heic', '.heif'],
  MP4: ['video/mp4', '.mp4'],
  MOV: ['video/quicktime', '.mov'],
  WebM: ['video/webm', '.webm'],
  PDF: ['application/pdf', '.pdf'],
} as const satisfies Record<string, readonly [string, ...string[]]>

export type FileFormat = keyof typeof FORMATS

/** What a browser shows as a picture. HEIC from an iPhone is added by whoever re-encodes it: Chrome and Edge do not draw it. */
export const IMAGE_FORMATS = ['JPG', 'PNG', 'WebP', 'GIF', 'AVIF'] as const satisfies readonly FileFormat[]

export const mimeOf = (format: FileFormat): string => FORMATS[format][0]

const UNKNOWN_TYPE = 'application/octet-stream'
const MEGABYTE = 1024 * 1024

/** The type of a file. A format the browser does not know (HEIC in Chrome and Firefox) comes without a type: it is taken from the name. */
export function fileTypeOf({ name, type }: Pick<FileFacts, 'name' | 'type'>): string {
  const declared = type.trim().toLowerCase()
  if (declared !== '' && declared !== UNKNOWN_TYPE) return declared
  const extension = /\.\w+$/u.exec(name.toLowerCase())?.[0] ?? ''
  return Object.values<readonly string[]>(FORMATS).find((marks) => marks.includes(extension))?.[0] ?? UNKNOWN_TYPE
}

/** The list in words: «JPG, PNG или PDF». */
export const formatList = (formats: readonly FileFormat[]): string =>
  new Intl.ListFormat(say.language, { type: 'disjunction' }).format(formats)

export interface FileRule {
  readonly maxMb: number
  /** Absent: any file, and the content is not checked. */
  readonly formats: readonly FileFormat[] | undefined
  /** For `<input accept>`: extensions too, since not every system knows the HEIC type. */
  readonly accept: string
  /** Why a file will not do, in words for a person; `undefined` — it will. */
  readonly check: (file: FileFacts) => string | undefined
}

/** `export const FILE_RULES = { avatar: fileRule({ maxMb: 5, formats: IMAGE_FORMATS }), contract: fileRule({ maxMb: 25, formats: ['PDF'] }) }` */
export function fileRule({ maxMb, formats }: { maxMb: number; formats?: readonly FileFormat[] }): FileRule {
  const accepted = formats?.flatMap((format): readonly string[] => FORMATS[format])
  return {
    maxMb,
    formats,
    accept: accepted?.join(',') ?? '',
    check(file) {
      const named = say.file(file.name)
      if (formats && accepted?.includes(fileTypeOf(file)) !== true) {
        return `${named} ${say.needs(formatList(formats))}`
      }
      if (file.size === 0) return `${named} ${say.isEmpty}`
      return file.size > maxMb * MEGABYTE ? `${named} ${say.isTooLarge(maxMb)}` : undefined
    },
  }
}
