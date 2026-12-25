import type { Checkout } from './checkout.ts'
import { definePlacesGuard } from './guard.ts'
import { ancestors, componentFile, place, type Tag, tagsOf } from './template.ts'

const ENTRIES = '{app,layers/*/app}/{app.vue,error.vue,{layouts,pages}/**/*.vue}'
/* От 15 КБ brotli каждый. */
const HEAVY = new Set(['UCalendar', 'UEditor', 'UTable'])
const WINDOWS = new Set(['UContextMenu', 'UDrawer', 'UDropdownMenu', 'UModal', 'UPopover', 'USlideover'])

const CHART = 'Unovis'
const CHART_IMPORT = /\bfrom\s*["']@unovis\//u

/* Вне слотов у окна — кнопка, которая его открывает. */
const isInWindow = (tag: Tag): boolean =>
  [tag, ...ancestors(tag)].some(({ slot, parent }) => slot !== undefined && WINDOWS.has(parent?.name ?? ''))

/** Тяжёлое → теги, с которых оно начинается: у спрятанного в окне — тег внутри окна, у графика — он сам. `undefined` — видно сразу. */
type Cargo = Map<string, Set<Tag | undefined>>

const cargoes = new WeakMap<Checkout, Map<string, Cargo>>()

/** Что приедет вместе с файлом. */
function cargoOf(project: Checkout, file: string): Cargo {
  let known = cargoes.get(project)
  if (known === undefined) cargoes.set(project, (known = new Map()))
  let cargo = known.get(file)
  if (cargo !== undefined) return cargo

  cargo = new Map()
  /* До обхода: компонент бывает вложен сам в себя. */
  known.set(file, cargo)
  const add = (what: string, tag: Tag | undefined): void => {
    cargo.set(what, (cargo.get(what) ?? new Set()).add(tag))
  }
  if (CHART_IMPORT.test(project.source(file).code)) add(CHART, undefined)
  for (const tag of tagsOf(project, file)) {
    if (tag.isLazy) continue
    const hidden = isInWindow(tag) ? tag : undefined
    if (HEAVY.has(tag.name)) add(tag.name, hidden)
    const own = componentFile(project, tag)
    if (own === undefined) continue
    for (const [what, tags] of cargoOf(project, own)) {
      /* Самое глубокое окно: правка в нём снимает вес со всех, кто его зовёт. */
      for (const inner of tags) add(what, inner ?? (what === CHART ? tag : hidden))
    }
  }
  return cargo
}

/**
 * Страница показывается, когда приехал весь её код, а календарь закрытого окна и график ей для этого не нужны. С `Lazy` они едут отдельно: окно
 * берёт своё, когда его открыли, график — следом за страницей.
 */
export const pageWeightGuard = definePlacesGuard(
  'Вес страниц',
  'страница не ждёт графиков и содержимого закрытых окон',
  (project) => {
    const found = new Map<string, { advice: string; cargo: Set<string> }>()
    for (const file of project.files(ENTRIES)) {
      for (const [what, tags] of cargoOf(project, file)) {
        if (what !== CHART && tags.has(undefined)) continue
        for (const tag of tags) {
          const where = tag === undefined ? `${file}:1` : place(tag)
          const advice = tag === undefined ? 'вынесите в компонент и зовите его через Lazy…' : `<Lazy${tag.name}>`
          const entry = found.get(where) ?? { advice, cargo: new Set() }
          entry.cargo.add(what)
          found.set(where, entry)
        }
      }
    }
    return Array.from(found, ([where, { advice, cargo }]) => `${where}: ${[...cargo].join(', ')} — ${advice}`)
  },
)
