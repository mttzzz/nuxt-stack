/* LOOKS AND DOES NOT TOUCH: the page is opened, measured, scrolled, shrunk and stretched. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding } from '../browser/api.ts'
import type { InspectWindow } from '../window.ts'
import { ofPage, ofRequest, readsOf } from './finding.ts'

/* A request made twice per opening. A neighboring window under the same login also re-reads the session:
   the session doesn't count. */
function askedTwice({ asked }: InspectWindow): Finding[] {
  const reads = asked.filter((request) => request.startsWith('GET ') && !request.includes('/get-session'))
  return [...Map.groupBy(reads, (request) => request)]
    .filter(([, same]) => same.length > 1)
    .map(([request, { length }]) => ofRequest('запрос дважды', request, `${length} раза за открытие`))
}

function complaintsOf({ complaints }: InspectWindow): Finding[] {
  const once = new Map(complaints.map((complaint) => [`${complaint.rule} ${complaint.text}`, complaint]))
  return [...once.values()].map(({ rule, text }) => ofRequest(rule, text))
}

/** Measures the whole of the open page: space, words, colors, requests, errors. */
export async function look(window: InspectWindow): Promise<Finding[]> {
  const noise = [...complaintsOf(window), ...askedTwice(window)]
  const unnamed = (await window.call('unnamedReads')).map((read) =>
    ofRequest('чтение не живое', read, 'нет live (в meta запроса, у списка — в его настройках): ни таблиц, ни причины'),
  )
  return [...(await window.call('measure', 'open')), ...(await window.axe()), ...noise, ...unnamed]
}

/** The same page with different data: its colors and requests are the same. */
export const lookStretched = async (window: InspectWindow): Promise<Finding[] | undefined> =>
  readsOf(window).length === 0 ? undefined : window.call('measure', 'open')

const [NARROWEST, WIDEST, WIDTH_STEP] = [320, 1920, 40]

/** Smoothly from a phone to a large screen: layout breaks between the usual widths. */
export async function atWidths(window: InspectWindow, what: 'widths' | 'hints'): Promise<Finding[]> {
  const seen = new Map<string, { finding: Finding; from: number; to: number }>()
  for (let width = NARROWEST; width <= WIDEST; width += WIDTH_STEP) {
    await window.page.setViewportSize({ width, height: 800 })
    await delay(50)
    await window.call('finishAnimations')
    for (const finding of await window.call('measure', what)) {
      const id = `${finding.rule} | ${finding.kind} | ${finding.where}`
      const before = seen.get(id)
      if (before) before.to = width
      else seen.set(id, { finding, from: width, to: width })
    }
  }
  return (
    [...seen.values()]
      /* A caption broken at every width is intentional, not a defect. */
      .filter(({ finding, from, to }) => !(finding.rule === 'подпись порвана' && from === NARROWEST && to === WIDEST))
      .map(({ finding, from, to }) => ({
        ...finding,
        what: `${finding.what} (ширина ${from === to ? from : `${from}–${to}`} px)`,
      }))
  )
}

/** The page as it has opened. */
export const widths = (window: InspectWindow): Promise<Finding[]> => atWidths(window, 'widths')

/** A date without a time is the same in any time zone: `goAway` opens a window in another one. */
export async function dates(
  home: InspectWindow,
  path: string,
  goAway: () => Promise<InspectWindow>,
): Promise<Finding[] | undefined> {
  const datesOf = async (window: InspectWindow): Promise<string[]> => {
    const lines = await window.call('lines')
    return lines.filter((line) => /\d\d\.\d\d\.\d{4}/u.test(line) && !/\d\d:\d\d/u.test(line))
  }
  const here = await datesOf(home)
  if (here.length === 0) return undefined
  const away = await goAway()
  await away.open(path)
  const there = await datesOf(away)
  const shapeOf = (line: string): string => line.replaceAll(/\d\d\.\d\d\.\d{4}/gu, '#')
  for (const line of here) {
    if (there.includes(line)) continue
    const twin = there.find((other) => shapeOf(other) === shapeOf(line) && !here.includes(other))
    if (twin === undefined) continue
    return [ofPage('дата зависит от пояса', '', `в Минске «${line.slice(0, 50)}», в Нью-Йорке «${twin.slice(0, 50)}»`)]
  }
  return []
}
