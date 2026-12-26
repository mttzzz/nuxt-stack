/* AMOUNTS in words: sizes, counts, how much lies in a draft. */

const KB = 1024
export const MB = KB * KB

const number = (value: number): string => value.toLocaleString('ru-RU', { maximumFractionDigits: value < 10 ? 1 : 0 })

/** «340 КБ», «1,2 МБ», «84 МБ». */
export const sizeWords = (bytes: number): string =>
  bytes < MB ? `${Math.max(1, Math.round(bytes / KB))} КБ` : `${number(bytes / MB)} МБ`

const rules = new Intl.PluralRules('ru-RU')

/** The form of a word after a number: `['файл', 'файла', 'файлов']`. */
export function plural(count: number, [one, few, many]: readonly [string, string, string]): string {
  const rule = rules.select(count)
  return rule === 'one' ? one : rule === 'few' ? few : many
}

export const fileCount = (count: number): string => `${count} ${plural(count, ['файл', 'файла', 'файлов'])}`

/** What a message will carry: «Запись и 17 файлов, 84 МБ». */
export function cargoWords(cargo: readonly { file: { size: number }; recording?: unknown }[]): string {
  const recordings = cargo.filter(({ recording }) => recording !== undefined).length
  const files = cargo.length - recordings
  const parts = [
    recordings === 0
      ? ''
      : recordings === 1
        ? 'Запись'
        : `${recordings} ${plural(recordings, ['запись', 'записи', 'записей'])}`,
    files === 0 ? '' : fileCount(files),
  ].filter(Boolean)
  return `${parts.join(' и ')}, ${sizeWords(cargo.reduce((sum, { file }) => sum + file.size, 0))}`
}
