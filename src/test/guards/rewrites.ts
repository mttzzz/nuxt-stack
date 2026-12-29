/* A TABLE EMPTIED AND FILLED AGAIN: a `delete` whose rows an `insert` of the same run brings back. A difference, which deletes what is gone and
   inserts what is new, looks much the same; whatever may be one is passed over, since a rewrite is seen in the metrics too. */

import { closing, type Source, topLevel, valueEnd } from './source.ts'

/* `tx.delete(orders)` and further on `tx.insert(orders)`. */
const WRITE = /\.\s*(?<what>delete|insert)\s*\(\s*(?<table>[\w$]+)/gu
const NEXT_CALL = /\s*\.\s*[\w$]+\s*\(/uy
/* The rows are named one by one: `inArray(orders.id, gone)`, `id = any(${gone})`, `id in ${gone}`. */
const LIST = /\b(?:notI|i)nArray\s*\(|\b(?:any|in)\s*\(?\s*\$\{/iu

const WHERE = /\.\s*where\s*\(/u
const ORDER = /\s*(?:(?<and>and)|[lg]te?|between)\s*\(/uy

/** What an order bounds, `lt(calls.startedAt, …)`, alone or as one of the conditions of an `and`, is erased by age, and the row inserted beside
 *  it is a new one. `start`: where the condition begins. */
function isByAge(bare: string, start: number): boolean {
  ORDER.lastIndex = start
  const found = ORDER.exec(bare)
  if (!found) return false
  if (found.groups?.and === undefined) return true
  const open = start + found[0].length - 1
  for (let at = open + 1; at < closing(bare, open); at = valueEnd(bare, at) + 1) if (isByAge(bare, at)) return true
  return false
}

const FUNCTION = /(?:=>|\))\s*(?::[^{};=]*)?$/u
const HEAD = /\b(?<word>if|for(?:\s+await)?|while|switch|catch)$/u
/* What stands before `.delete(` or before an opening bracket in the same expression: `return await tx`, `await Promise.all`. */
const RECEIVER = /(?:(?:return|await|void)\b\s*)*(?:[\w$]+(?:\s*[?!]?\.\s*[\w$]+)*)?\s*$/u
const CASE = /\b(?:case\b[^:?{};]*|default\s*):$/u
/* Only so that nothing is asked of the database for no rows. */
const NOT_EMPTY = /^\s*(?<list>[\w$.]+)\.length\s*(?:(?:>|!==?)\s*0|>=\s*1)?\s*$/u

interface Place {
  /** Where the body of its function opens. */
  body: number
  /** Branches it stands in: another place with the same ones runs whenever this one does. */
  branches: string
  loops: number[]
}

/** The bracket that the last one of `text` closes. */
function openerOf(text: string): number {
  let depth = 0
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (')]}'.includes(text[index]!)) depth += 1
    else if ('([{'.includes(text[index]!) && (depth -= 1) === 0) return index
  }
  return 0
}

/** The word before the brackets that `text` ends with: `if (…)`. */
function headOf(text: string): { word: string | undefined; before: string; inside: string } {
  const open = openerOf(text)
  const before = text.slice(0, open).trimEnd()
  const found = HEAD.exec(before)
  return {
    word: found?.groups?.word,
    before: before.slice(0, found?.index),
    inside: text.slice(open + 1, -1),
  }
}

function placeOf(bare: string, offset: number, inserted = ''): Place {
  const branches: string[] = []
  const loops: number[] = []

  /** What decides whether, and how often, that which begins at `end` runs. */
  function look(end: number, isBlock: boolean): void {
    let text = bare.slice(0, end).trimEnd()
    if (!isBlock) text = text.replace(RECEIVER, '').trimEnd()
    while (text.endsWith(')')) {
      const { word, before, inside } = headOf(text)
      if (word === undefined) return
      if (word === 'switch') {
        const labels = topLevel(`${bare.slice(end, offset)}}`).match(/\bcase\b|\bdefault\s*:/gu)?.length ?? 0
        branches.push(`${String(end)}.${String(labels)}`)
        return
      }
      if (word === 'if') {
        const { list } = NOT_EMPTY.exec(inside)?.groups ?? {}
        if (
          list === undefined ||
          !new RegExp(String.raw`(?<![\w$.])${RegExp.escape(list)}(?![\w$])`, 'u').test(inserted)
        )
          branches.push(String(end))
      } else if (word === 'catch') branches.push(String(end))
      else loops.push(end)
      text = before.trimEnd()
    }
    if (/(?:&&|\|\||\?|\b(?:else|catch))$/u.test(text) || (text.endsWith(':') && !CASE.test(text))) {
      branches.push(String(end))
    } else if (!isBlock && text.endsWith('=>')) loops.push(end)
  }

  look(offset, false)
  for (let depth = 0, index = offset - 1; index >= 0; index -= 1) {
    const char = bare[index]!
    if (')]}'.includes(char)) depth += 1
    else if ('([{'.includes(char)) {
      if (depth > 0) depth -= 1
      else {
        const text = bare.slice(0, index).trimEnd()
        const isHead = text.endsWith(')') && headOf(text).word !== undefined
        if (char === '{' && FUNCTION.test(text) && !isHead) return { body: index, branches: branches.join(' '), loops }
        look(index, char === '{')
      }
    }
  }
  return { body: 0, branches: branches.join(' '), loops }
}

/** Where such an `insert` stands, with its table. */
export function rewritesOf(
  { bare, code }: Source,
  isWatched: (table: string) => boolean,
): { table: string; at: number }[] {
  const emptied: (Place & { table: string })[] = []
  return [...bare.matchAll(WRITE)].flatMap(({ index, groups }) => {
    const { what, table = '' } = groups ?? {}
    if (!isWatched(table)) return []
    let end = closing(bare, bare.indexOf('(', index)) + 1
    for (NEXT_CALL.lastIndex = end; NEXT_CALL.test(bare); NEXT_CALL.lastIndex = end) {
      end = closing(bare, NEXT_CALL.lastIndex - 1) + 1
    }
    const statement = code.slice(index, end)
    if (what === 'delete') {
      const where = WHERE.exec(bare.slice(index, end))
      const isAged = where !== null && isByAge(bare, index + where.index + where[0].length)
      if (!isAged && !LIST.test(statement)) emptied.push({ table, ...placeOf(bare, index) })
      return []
    }
    const own = placeOf(bare, index, statement)
    const found = emptied.findIndex(
      (one) =>
        one.table === table &&
        one.body === own.body &&
        one.branches === own.branches &&
        /* One row after another is a list too. */
        one.loops.every((loop) => own.loops.includes(loop)),
    )
    if (found === -1) return []
    emptied.splice(found, 1)
    return [{ table, at: index }]
  })
}
