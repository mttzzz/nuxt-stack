/* SECRETS OF THE BASE IN ANSWERS: whatever a key is called on the way out, its value gives it away. No value is ever put into the
   output. */
import { leavesOf, tokenOf } from './body.ts'
import type { Change, SecretColumn } from './journal.ts'
import { isDistinct } from './records.ts'

/* A value this long is not a part of another one by chance; a shorter one has to stand as a word of its own. */
const GLUED_LENGTH = 8

interface Form {
  written: string
  word: RegExp | undefined
}

/** The value as it is and as JSON writes it. */
const formsOf = (value: string): Form[] =>
  [...new Set([value, JSON.stringify(value).slice(1, -1)])].map((written) => ({
    written,
    word: written.length < GLUED_LENGTH ? tokenOf(written) : undefined,
  }))

const carries = (text: string, forms: readonly Form[]): boolean =>
  forms.some(({ written, word }) => text.includes(written) && (word === undefined || word.test(text)))

/** `ids` — ids of records and people: standing in a secret column, they are no secret. */
export function createSecrets(columns: readonly SecretColumn[], ids: readonly string[] = []) {
  const known = new Set(ids)
  const isSecret = (value: string): boolean => isDistinct(value) && !known.has(value)
  const held = columns.map(({ rows, ...entry }) => ({
    ...entry,
    rows: rows.map(({ keys, values }) => ({
      keys: keys.flatMap((key) => (key !== null && isDistinct(key) ? [{ written: key, word: tokenOf(key) }] : [])),
      values: values.filter(isSecret).map(formsOf),
    })),
  }))
  const blind = held.filter(({ rows }) => rows.every(({ values }) => values.length === 0)).map(({ name }) => name)
  if (blind.length > 0) {
    throw new Error(
      `secrets: nothing to look for in ${blind.join(', ')} — no value of four characters stands there and none could be put, so these columns prove nothing: give the stand a row with one`,
    )
  }
  /* The longer one first: a value may hold a shorter one. */
  const hidden = held
    .flatMap(({ rows }) => rows.flatMap(({ values }) => values.flat()))
    .map(({ written }) => written)
    .toSorted((a, b) => b.length - a.length)
  /* Columns a record of which some answer has shown. */
  const shown = new Set<string>()

  return {
    /**
     * Columns whose value the answer carries: one standing in the base, or one this request has just written. `own` — what the caller holds
     * already, the cookies: Better Auth answers with the caller's own session token.
     */
    find(answer: string, changes: readonly Change[], request?: unknown, own = ''): string[] {
      const sent = leavesOf(request).map(({ value }) => String(value))
      const isLeaked = (forms: readonly Form[]): boolean => carries(answer, forms) && !carries(own, forms)
      const found = held.filter(
        ({ tables, column, rows }) =>
          rows.some(({ values }) => values.some(isLeaked)) ||
          changes
            .filter(({ table }) => tables.includes(table))
            .flatMap(({ after }) => leavesOf(after?.[column]))
            .flatMap(({ value }) => (typeof value === 'string' || typeof value === 'number' ? [String(value)] : []))
            /* A value two fields of the request carry proves nothing: the answer may be showing the other one. */
            .some(
              (value) => isSecret(value) && sent.indexOf(value) === sent.lastIndexOf(value) && isLeaked(formsOf(value)),
            ),
      )
      for (const { name } of found) shown.add(name)
      return found.map(({ name }) => name)
    },
    /** An answer that is not a refusal and names a record shows it, unless the record is the caller's own. */
    see(status: number, answer: string, own: string): void {
      if (status >= 400) return
      for (const { name, rows } of held) {
        if (shown.has(name)) continue
        if (rows.some(({ keys, values }) => carries(answer, keys) && !values.some((forms) => carries(own, forms)))) {
          shown.add(name)
        }
      }
    },
    /** Columns no record of which any answer has shown: nothing is proven about them. */
    unseen: (): string[] => held.filter(({ name }) => !shown.has(name)).map(({ name }) => name),
    /** A quoted text without the values. */
    hide: (text: string): string => hidden.reduce((rest, value) => rest.replaceAll(value, '…'), text),
  }
}
