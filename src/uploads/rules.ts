/* ПРАВИЛО ФАЙЛА — одно для формы и сервера: форма сверяет файл до загрузки, сервер — выдавая билет. Без зависимостей: едет во вкладку. */

/** Файл, каким его знает браузер: `File` подходит как есть. */
export interface FileFacts {
  name: string
  size: number
  type: string
}

/** Билет: куда браузеру положить файл. Ключ он вернёт в запись. */
export interface UploadTicket {
  key: string
  uploadUrl: string
  headers: Record<string, string>
  /** Запасной путь через сервер, если до хранилища браузер не достаёт. */
  relayUrl?: string
}

/* Формат под именем, каким его зовёт человек: типы и расширения. Здесь только то, что сервер узнаёт по первым байтам (`./content.ts`). SVG
   нет намеренно: в нём бывает скрипт. */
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

/** Что браузер покажет картинкой. HEIC с iPhone добавляет тот, кто его перекодирует: Chrome и Edge его не рисуют. */
export const IMAGE_FORMATS = ['JPG', 'PNG', 'WebP', 'GIF', 'AVIF'] as const satisfies readonly FileFormat[]

export const mimeOf = (format: FileFormat): string => FORMATS[format][0]

const UNKNOWN_TYPE = 'application/octet-stream'
const MEGABYTE = 1024 * 1024

/** Тип файла. Формат, которого браузер не знает (HEIC в Chrome и Firefox), приходит без типа: такой выводится по имени. */
export function fileTypeOf({ name, type }: Pick<FileFacts, 'name' | 'type'>): string {
  const declared = type.trim().toLowerCase()
  if (declared !== '' && declared !== UNKNOWN_TYPE) return declared
  const extension = /\.\w+$/u.exec(name.toLowerCase())?.[0] ?? ''
  return Object.values<readonly string[]>(FORMATS).find((marks) => marks.includes(extension))?.[0] ?? UNKNOWN_TYPE
}

/** «JPG, PNG или PDF». */
export const formatList = (formats: readonly FileFormat[]): string =>
  new Intl.ListFormat('ru', { type: 'disjunction' }).format(formats)

export interface FileRule {
  readonly maxMb: number
  /** Нет — любой файл, и содержимое не сверяется. */
  readonly formats: readonly FileFormat[] | undefined
  /** Для `<input accept>`: и расширения, потому что не каждая система знает тип HEIC. */
  readonly accept: string
  /** Чем файл не годится, словами для человека; `undefined` — годится. */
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
      const named = `Файл «${file.name}»`
      if (formats && accepted?.includes(fileTypeOf(file)) !== true) {
        return `${named} не подходит: нужен ${formatList(formats)}`
      }
      if (file.size === 0) return `${named} пустой`
      return file.size > maxMb * MEGABYTE ? `${named} больше ${String(maxMb)} МБ` : undefined
    },
  }
}
