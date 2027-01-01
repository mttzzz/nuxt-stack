/* DELIBERATE BREAKAGES FOR THE SELF-TEST. They are inserted into a live portal page before the inspection: a rule that goes red on a clean test
   stand could have gone blind on a different shell, and its silence looks like a clean portal. Styles are in the markup: the portal's global
   styles will not fix the breakage. */

import type { PageApi } from './api.ts'
import { isShown, styleOf } from './boxes.ts'
import { language } from './content.ts'

const BUTTON = 'min-width:120px;height:40px;padding:4px 10px;border:1px solid #666'

/** Rule name — what to insert to make it go red. */
const PLANTS: Record<string, string> = {
  'страница едет вбок': '<div style="position:absolute;left:0;top:0;width:200vw;height:2px"></div>',
  'за краем': `<div style="overflow:hidden"><button style="margin-left:100%;${BUTTON}">Сохранить</button></div>`,
  'не долистать': `<div style="height:40px;overflow:hidden"><div style="height:60px"></div><button style="${BUTTON}">Сохранить</button></div>`,
  'текст обрезан':
    '<div style="width:120px;overflow:hidden;white-space:nowrap">Название заказа, которое не поместилось</div>',
  'текст вылез из плашки':
    '<div style="width:120px;border:1px solid #666;white-space:nowrap">Название заказа, которое не поместилось</div>',
  'текст на соседней ячейке': `<table style="table-layout:fixed;width:300px"><tbody><tr>
    <td style="width:100px;white-space:nowrap">Название заказа подлиннее</td><td style="width:200px;padding-left:160px">12</td>
  </tr></tbody></table>`,
  'подпись усечена': `<button style="${BUTTON};width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Отправить заказ на склад</button>`,
  'подсказка обрезана':
    '<input placeholder="Номер заказа, имя клиента или телефон" style="min-width:0;width:120px;height:40px;border:1px solid #666">',
  'заголовок пропал':
    '<div style="display:flex;width:200px"><h1 style="min-width:0;flex:1 1 0;overflow:hidden;white-space:nowrap">Завершённые заказы</h1><div style="flex:none;width:200px">Все</div></div>',
  'слова столбиком': '<div style="width:10px;overflow-wrap:anywhere">Иванова Мария Петровна</div>',
  'видно только под мышью': `<button style="opacity:0;${BUTTON}">Удалить</button>`,
  'значок на тексте': `<button style="position:relative;text-align:left;${BUTTON};width:180px">Склад с длинным именем<svg width="20" height="20" style="position:absolute;left:60px;top:8px"></svg></button>`,
  'тексты наехали':
    '<div style="position:relative;height:30px"><span style="position:absolute;left:0">12.12.2026 в обед</span><span style="position:absolute;left:40px">29 123-45-67</span></div>',
  'слова слиплись': '<div style="display:flex"><div>Склад</div><div>Конечный</div></div>',
  накрыто: `<div style="position:relative;width:120px"><button style="${BUTTON}">Сохранить</button><div style="position:absolute;inset:0;background:#999">Поверх</div></div>`,
  'закреплённое закрыло': `<div style="height:120px;overflow:auto"><div style="position:sticky;top:0;height:110px;background:#999">Шапка</div><button style="${BUTTON}">Сохранить</button><div style="height:300px"></div></div>`,
  'ссылка в никуда': '<a href="/no-such-page-of-inspect">Звонки за день</a>',
  'только мышью': '<div style="cursor:pointer;width:120px;height:40px">Развернуть</div>',
  'мелкая цель': `<div><button style="${BUTTON}">Фильтр</button><button aria-label="Убрать" style="display:inline-block;min-width:0;width:12px;height:12px;padding:0">×</button></div>`,
  'мусор в тексте': '<p>Итого: NaN BYN</p>',
  'сырой id': '<p>3f2504e0-4f89-41d3-9a0c-0305e82c3301</p>',
  'ошибка не по-русски': '<p role="alert">Invalid input: expected string</p>',
  'текст сервера без метки': '<p role="alert">Invalid input: expected string</p>',
  'чужая тема': '<div data-foreign style="height:40vh"></div>',
  'битая картинка': '<img alt="Фото" src="data:image/png;base64,AAAA" style="width:80px;height:60px">',
  'вечная перерисовка':
    '<style>@keyframes inspect-planted{from{background-position:0}to{background-position:200px}}</style><div style="width:200px;height:40px;background:linear-gradient(90deg,#fff,#999);animation:inspect-planted 2s linear infinite"></div>',
  'вечная загрузка': '<div aria-busy="true" style="width:200px;height:40px"></div>',
  'не прочесть': '<p style="color:#fdfdfd;background:#fff">Не видно никому</p>',
  'кнопка без имени': `<button style="${BUTTON}"><svg width="20" height="20"></svg></button>`,
}

/* In a flex or grid that centers everything, the inserted content would shrink to zero, and the page background would paint over it. */
const WRAPPER = 'position:relative;z-index:1;flex:none;width:100%;grid-column:1/-1'

const widthOf = (element: Element): number => element.getBoundingClientRect().width
/** How much of the window the element takes now. */
function onScreen(element: Element): number {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  const width = Math.min(right, innerWidth) - Math.max(left, 0)
  const height = Math.min(bottom, innerHeight) - Math.max(top, 0)
  return Math.max(width, 0) * Math.max(height, 0)
}
const isRow = (element: Element): boolean => {
  const { display, flexDirection } = styleOf(element)
  return display.includes('flex') && flexDirection.startsWith('row') && element.children.length > 0
}

/* The page body that takes the most of the screen: a hidden menu comes first in the markup, and the last card of a long page lies far below,
   where a planted breakage is not looked at. In a flex row the inserted content would end up beside the content, so from a row we descend
   into the widest thing in it. */
function host(): Element {
  const bodies = [...document.querySelectorAll('[data-slot="body"],main,[id^="dashboard-panel"]')].filter((element) => {
    const { width, height } = element.getBoundingClientRect()
    return isShown(element) && width > 200 && height > 100
  })
  let place = bodies.toSorted((a, b) => onScreen(b) - onScreen(a))[0] ?? document.body
  while (isRow(place)) {
    place = [...place.children].reduce((widest, child) => (widthOf(child) > widthOf(widest) ? child : widest))
  }
  return place
}

/* Contrast and names are computed by axe, and not every project has it. The theme is visible from the class on `html`. */
const hasAxe = (): boolean => window.axe !== undefined
const NEEDS: Record<string, () => boolean> = {
  'не прочесть': hasAxe,
  'кнопка без имени': hasAxe,
  'ошибка не по-русски': () => language() === undefined,
  'текст сервера без метки': () => language() !== undefined,
  'чужая тема': () => /\b(?:light|dark)\b/u.test(document.documentElement.className),
}

export const plants: PageApi['plants'] = () => Object.keys(PLANTS).filter((rule) => NEEDS[rule]?.() ?? true)

export const plant: PageApi['plant'] = (rule) => {
  const planted = document.createElement('div')
  planted.dataset.testid = 'planted'
  planted.style.cssText = WRAPPER
  planted.innerHTML = PLANTS[rule]!
  const isDark = document.documentElement.classList.contains('dark')
  const foreign = planted.querySelector<HTMLElement>('[data-foreign]')
  if (foreign) foreign.style.background = isDark ? '#fff' : '#000'
  if (rule === 'страница едет вбок') document.body.append(planted)
  else host().prepend(planted)
}

export const unplant: PageApi['unplant'] = () => {
  document.querySelector('[data-testid="planted"]')?.remove()
}
