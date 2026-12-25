/* СМОТРИТ И НЕ ТРОГАЕТ: страница открыта, замерена, прокручена, сжата и растянута. */
import { setTimeout as delay } from 'node:timers/promises'

import type { Finding } from '../browser/api.ts'
import type { InspectWindow } from '../window.ts'
import { ofPage, ofRequest, readsOf } from './finding.ts'

/* Запрос дважды за открытие. Сессию перечитывает и соседнее окно под тем же входом: она не в счёт. */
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

/** Открытую страницу меряет всю: место, слова, цвета, запросы, ошибки. */
export async function look(window: InspectWindow): Promise<Finding[]> {
  const noise = [...complaintsOf(window), ...askedTwice(window)]
  return [...(await window.call('measure', 'open')), ...(await window.axe()), ...noise]
}

/** Та же страница с другими данными: цвета и запросы у неё те же. */
export const lookStretched = async (window: InspectWindow): Promise<Finding[] | undefined> =>
  readsOf(window).length === 0 ? undefined : window.call('measure', 'open')

const [NARROWEST, WIDEST, WIDTH_STEP] = [320, 1920, 40]

/** Плавно от телефона до большого экрана: вёрстка ломается между привычными ширинами. */
export async function widths(window: InspectWindow): Promise<Finding[]> {
  const seen = new Map<string, { finding: Finding; from: number; to: number }>()
  for (let width = NARROWEST; width <= WIDEST; width += WIDTH_STEP) {
    await window.page.setViewportSize({ width, height: 800 })
    await delay(50)
    await window.call('finishAnimations')
    for (const finding of await window.call('measure', 'widths')) {
      const id = `${finding.rule} | ${finding.kind} | ${finding.where}`
      const before = seen.get(id)
      if (before) before.to = width
      else seen.set(id, { finding, from: width, to: width })
    }
  }
  return (
    [...seen.values()]
      /* Подпись, порванная на любой ширине, — замысел, а не поломка. */
      .filter(({ finding, from, to }) => !(finding.rule === 'подпись порвана' && from === NARROWEST && to === WIDEST))
      .map(({ finding, from, to }) => ({
        ...finding,
        what: `${finding.what} (ширина ${from === to ? from : `${from}–${to}`} px)`,
      }))
  )
}

/** Дата без времени одна и та же в любом поясе: `goAway` открывает окно в другом. */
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
