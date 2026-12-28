/* WHAT AN ANSWER DIFFERS BY. A time of the reading or a signed link is new at every read and says nothing of a row. */

import { setTimeout as delay } from 'node:timers/promises'

/* A clock of whole seconds stands still between two reads in a row. */
const APART_MS = 1_100

/** The value of JSON, or the text as it is. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const isNode = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Places where two answers differ: the path in the JSON with any place of a list as one, `.items.*.at`; all of it is `''`. */
function differences(one: unknown, two: unknown, at = '', found = new Set<string>()): Set<string> {
  if (one === two) return found
  const isList = Array.isArray(one)
  if (!isNode(one) || !isNode(two) || isList !== Array.isArray(two)) return found.add(at)
  const keys = new Set([...Object.keys(one), ...Object.keys(two)])
  /* A list of another length differs as a whole. */
  if (isList && keys.size !== Math.min(Object.keys(one).length, Object.keys(two).length)) return found.add(at)
  for (const key of keys) differences(one[key], two[key], `${at}.${isList ? '*' : key}`, found)
  return found
}

/** Reads twice with nothing changed: where the two differ, the answer differs by itself. */
export async function readStill(read: () => Promise<string[]>) {
  const first = await read()
  await delay(APART_MS)
  const second = await read()
  const bodies = first.map(parsed)
  const volatile = bodies.map((body, index) => differences(body, parsed(second[index]!)))
  return {
    /** Nothing of any answer stays the same, or one could not be read. */
    isBlind: first.includes('') || volatile.every((places) => places.has('')),
    /** The place of the answer that differs from the former one by more than it does by itself; -1: none does. */
    changedIn: (now: readonly string[]): number =>
      now.findIndex(
        (text, index) =>
          text !== '' &&
          [...differences(bodies[index], parsed(text))].some(
            (place) => ![...volatile[index]!].some((own) => place === own || place.startsWith(`${own}.`)),
          ),
      ),
  }
}
