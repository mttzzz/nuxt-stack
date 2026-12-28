/* WHAT A TILE SHOWS AND WHERE IT STANDS IN THE ORDER, from the description alone: no portal and no row is known here by name. */

import { LINE } from './pack.ts'
import type {
  ProfileFact,
  ChipsRow,
  ListItem,
  ListRow,
  OwnRow,
  PasswordRow,
  ProfilePerson,
  ProfileRow,
  ProfileSection,
  TelegramRow,
  TextRow,
} from './types.ts'

/** `hero`: the one thing that matters today, wide; `ordinary`: a subject with something to draw; `quiet`: a line or two, without a surface. */
export type Weight = 'hero' | 'ordinary' | 'quiet'

export const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

const plural = new Intl.PluralRules('ru')
/** The form of a noun that goes after `count`: «3 устройства». */
export function nounOf(nouns: readonly [string, string, string], count: number): string {
  const form = plural.select(count)
  return nouns[form === 'one' ? 0 : form === 'few' ? 1 : 2]
}

/** What a row says in words, if it says anything. */
export function wordsOf(row: ProfileRow): string | undefined {
  if (row.kind === 'text') return row.value || undefined
  if (row.kind === 'choice') return row.options.find(({ value }) => value === row.value)?.label
  return row.kind === 'link' ? row.value : undefined
}

/** A section whose rows are all empty chips has nothing to say. */
export const isShown = ({ isLoading, failure, summary, rows }: ProfileSection): boolean =>
  Boolean(isLoading || failure || summary) || rows.some((row) => row.kind !== 'chips' || row.items.length > 0)

/** Its data are on their way and there is nothing of them yet: a skeleton over data asked for anew would take away what is being typed. */
export const isBlank = ({ isLoading, failure, summary, rows }: ProfileSection): boolean =>
  isLoading === true && !failure && summary === undefined && rows.length === 0

/** Tells whether the head already says these words: a tile does not repeat them. */
export function saidBy({ name, email, words, facts }: ProfilePerson): (words: string) => boolean {
  const said = new Set([name, email, ...(words ?? []), ...(facts ?? []).map(wordsOf)])
  return (value) => said.has(value)
}

export interface Attention {
  row: TextRow | TelegramRow
  /** `warn`: something is broken or missing; `call`: an offer. */
  tone: 'warn' | 'call'
  title: string
  text: string
}

function askedOf(row: ProfileRow, hint: string | undefined): Attention | undefined {
  if (row.kind === 'text') {
    if (row.value || !row.needed) return undefined
    const empty = row.empty ?? 'не указан'
    const title = `${row.label} ${empty.charAt(0).toLowerCase()}${empty.slice(1)}`
    return { row, tone: 'warn', title, text: row.needed }
  }
  if (row.kind !== 'telegram' || row.state === 'on') return undefined
  if (row.state === 'blocked') {
    const why = [row.last, 'Вы остановили нашего бота: откройте его и нажмите «Запустить»'].filter(Boolean).join('. ')
    return { row, tone: 'warn', title: `${row.label} не доставляет сообщения`, text: `${why}.` }
  }
  return { row, tone: 'call', title: `${row.label} не подключён`, text: hint ?? 'Подключается за минуту с телефона' }
}

export interface Face {
  attention: Attention | undefined
  /** The row the tile draws: a connection, things in a row, a picture by the portal, the dots of a password. */
  main: TelegramRow | ListRow | OwnRow | PasswordRow | undefined
  chips: ChipsRow[]
  /** What the portal wants pressed on the tile itself, two at most. */
  quick: ProfileRow[]
  /** A value in words under its name. */
  statements: ProfileRow[]
  /** The corner of the heading: «3 устройства». */
  amount: string | undefined
  /** The news behind the links of the section. */
  news: number
  /** What a section with nothing to draw and nothing to press still says. */
  note: string | undefined
}

const isDrawing = (row: ProfileRow): row is TelegramRow | ListRow | OwnRow =>
  row.kind === 'telegram' || row.kind === 'list' || (row.kind === 'own' && row.isPicture === true)

export function faceOf(section: ProfileSection, isSaid: (words: string) => boolean): Face {
  const { rows, summary, hint } = section
  let attention: Attention | undefined
  for (const row of rows) {
    const asked = askedOf(row, hint)
    if (asked && (!attention || (attention.tone === 'call' && asked.tone === 'warn'))) attention = asked
  }
  /* A summary says it all by itself. */
  const main = summary ? undefined : (rows.find(isDrawing) ?? rows.find((row) => row.kind === 'password'))
  const chips = summary ? [] : rows.filter((row): row is ChipsRow => row.kind === 'chips' && row.items.length > 0)
  const quick = rows
    .filter((row) => row.quick && row !== main && row !== attention?.row && row.kind !== 'chips')
    .slice(0, 2)
  const statements: ProfileRow[] = []
  if (!summary) {
    const most = main || chips.length > 0 ? 1 : 2
    for (const row of rows) {
      if (statements.length === most) break
      if (row === attention?.row || row.quick) continue
      if (row.kind !== 'text' && row.kind !== 'choice' && (row.kind !== 'link' || main)) continue
      const words = wordsOf(row)
      if (words !== undefined && !isSaid(words)) statements.push(row)
    }
  }
  const amount =
    main?.kind === 'list' && main.items.length > 0
      ? `${main.items.length} ${nounOf(main.nouns, main.items.length)}`
      : summary?.quote && !summary.unit
        ? summary.value
        : undefined
  let news = 0
  for (const row of rows) if (row.kind === 'link') news += row.count ?? 0
  const isSilent = !summary && !main && !attention && chips.length + quick.length + statements.length === 0
  let note: string | undefined
  if (isSilent) {
    const switches = rows.filter((row) => row.kind === 'switch')
    note =
      switches.length > 1
        ? `Включено ${switches.filter((row) => row.on).length} из ${switches.length}`
        : (hint ?? rows.map(({ label }) => label).join(', '))
  }
  return { attention, main, chips, quick, statements, amount, news, note }
}

/** The thing of a list a tile names: the one in the person's hands, else one with a mark, else the first. */
export const leadOf = ({ items }: ListRow): ListItem | undefined =>
  items.find(({ isThis }) => isThis) ?? items.find(({ badge }) => badge) ?? items[0]

/** One more line of a tile with room to spare. */
export interface MoreLine {
  id: string
  label: string
  value: string
}

const CHIPS = 3

/** What the section still has to say in single lines, in its own order: the other things of the drawn list first, then the values of the rows
    that are not on the tile already. */
export function moreOf(section: ProfileSection, face: Face, isSaid: (words: string) => boolean): MoreLine[] {
  const { rows, summary } = section
  const lines: MoreLine[] = []
  const said = [summary?.value, summary?.progress?.label, summary?.caption].filter((words) => words !== undefined)
  const add = (id: string, label: string, value: string | undefined): void => {
    if (!value || isSaid(value) || said.some((words) => value.includes(words))) return
    lines.push({ id, label, value })
  }
  if (face.main?.kind === 'list') {
    const lead = leadOf(face.main)
    for (const item of face.main.items)
      if (item !== lead) add(`${face.main.id}:${item.id}`, item.label, item.detail ?? item.badge)
  }
  const shown = new Set<ProfileRow | undefined>([face.main, face.attention?.row, ...face.quick, ...face.statements])
  for (const row of rows) {
    if (shown.has(row)) continue
    if (row.kind === 'chips') {
      const rest = face.chips.includes(row) ? row.items.slice(CHIPS) : row.items
      add(row.id, face.chips.includes(row) ? `${row.label}, ещё` : row.label, rest.map(({ label }) => label).join(', '))
    } else if (row.kind === 'switch') add(row.id, row.label, row.on ? 'Включено' : 'Выключено')
    else if (row.kind === 'list') {
      if (row.items.length > 0) add(row.id, row.label, `${row.items.length} ${nounOf(row.nouns, row.items.length)}`)
    } else if (row.kind === 'password' || row.kind === 'action') add(row.id, row.label, row.value)
    else add(row.id, row.label, wordsOf(row))
  }
  return lines
}

/** How many of them fit whole into so much room; the hairline over them stands in the first one's place. */
export const linesIn = (room: number): number => Math.max(0, Math.floor(room / LINE) - 1)
/** The room so many of them fill. */
export const roomOf = (lines: number): number => (lines === 0 ? 0 : (lines + 1) * LINE)

export interface Placed {
  id: string
  weight: Weight
  /** A half of a phone's screen is too narrow for it. */
  isRoomy: boolean
  /** Two columns are not too much for it: a chart, or a drawing to set beside what it asks. */
  isWide: boolean
  isAsking: boolean
  /** Lines it can add when its place is higher than its content. */
  lines: number
}

/** THREE WEIGHTS AND AN ORDER: the main one of the portal, if it has named one, then what asks for attention comes, then what the portal sums up
    richly, then the rest, those with more rows first. The first of them, if it is the main one, asks or sums up richly, is the hero. */
export function arrange(person: ProfilePerson, sections: readonly ProfileSection[]): Placed[] {
  const isSaid = saidBy(person)
  const ranked = sections.filter(isShown).map((section) => {
    const { id, summary, rows, isLoading, failure, isMain } = section
    const face = faceOf(section, isSaid)
    const { attention, main, chips, quick } = face
    const rank = isMain
      ? 5
      : attention
        ? attention.tone === 'warn'
          ? 4
          : 3
        : summary
          ? summary.progress || summary.bars
            ? 2
            : 1
          : 0
    const isDrawn = Boolean(summary) || chips.length > 0 || (main !== undefined && main !== attention?.row)
    const isQuiet =
      !isLoading && !failure && !attention && !summary && chips.length === 0 && (!main || main.kind === 'password')
    const placed: Placed = {
      id,
      weight: isQuiet ? 'quiet' : 'ordinary',
      isRoomy: Boolean(attention) || main?.kind === 'own' || quick.length > 0,
      isWide: Boolean(summary?.bars) || (isDrawn && (Boolean(attention) || quick.length > 0)),
      isAsking: Boolean(attention),
      lines: isLoading || failure ? 0 : moreOf(section, face, isSaid).length,
    }
    return { placed, rank, length: rows.length }
  })
  /* Stable: sections that weigh the same keep the portal's order. */
  ranked.sort((one, other) => other.rank - one.rank || other.length - one.length)
  const [first] = ranked
  if (first && first.rank >= 2) first.placed.weight = 'hero'
  return ranked.map(({ placed }) => placed)
}

/** Whether a fact takes the whole line of a narrow head: a half of it holds some 22 letters, or 18 and the sign after them, a pencil, an
 *  arrow or that of a list. With less room the sign would drop under the words, and an address would break. */
export function isLong(row: ProfileFact, isVisit: boolean): boolean {
  const isBareText = row.kind === 'text' && (isVisit || row.locked !== undefined || !(row.save ?? row.confirm))
  return (wordsOf(row)?.length ?? 0) > (isBareText ? 22 : 18)
}
