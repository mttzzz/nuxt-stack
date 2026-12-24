import { defineNuxtPlugin, useHead } from 'nuxt/app'

import { type KeyboardMemory, rememberKeyboard, visibleAreaOf } from './visible-area.ts'

/* Пока человек печатает, каркас и окна стоят на видимой части страницы: `--view-top` и `--view-h` (умолчания — в mobile.css). Без поля в
   фокусе ничего не держим, что бы ни говорили числа: закрыв клавиатуру, iOS оставляет сдвиг (WebKit 297779), а после поворота — чужую
   высоту (WebKit 218983). */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/* Клавиатура едет примерно столько: числа перечитываем ещё раз, а поле, из которого ушли, пока считаем активным — иначе кнопка отправки
   убежит из-под пальца. */
const SETTLE_MS = 400

/* Память о высоте переживает перезапуск, а сам сбой после поворота — нет: он живёт столько же, сколько сеанс. */
const KEYBOARDS = 'nuxt-stack:keyboards'
const TURNED = 'nuxt-stack:screen-turned'

/* Хранилище бывает закрыто: тогда запас вместо памяти. */
function readKeyboards(): KeyboardMemory {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEYBOARDS) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, height]) => typeof height === 'number'))
  } catch {
    return {}
  }
}
function save(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value)
  } catch {}
}
function wasTurned(): boolean {
  try {
    return sessionStorage.getItem(TURNED) !== null
  } catch {
    return false
  }
}

/* По этой полосе iOS красит строку состояния у значка на экране «Домой». Без неё та навсегда остаётся цвета, с которым приложение
   запустилось: его даёт экран загрузки во весь экран, и после смены темы он уже не меняется. Почти прозрачна: сквозь такую iOS берёт фон
   страницы. Непрозрачная под страницей не помогает. */
function addStatusStrip(): void {
  const strip = document.createElement('div')
  strip.className = 'nuxt-stack-status-strip'
  strip.setAttribute('aria-hidden', 'true')
  document.body.append(strip)
}

/* iPhone приближает страницу на поле мельче 16 px, и та остаётся приближённой. Предел масштаба это снимает; только на iPhone: Android по
   нему запретил бы человеку увеличить страницу самому. Через `useHead`: правку самого тега Nuxt при запуске вернул бы назад. */
function keepScale(): void {
  const content = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
  if (content === undefined || content.includes('maximum-scale')) return
  useHead({ meta: [{ name: 'viewport', content: `${content}, maximum-scale=1` }] })
}

const isInField = (): boolean => document.activeElement?.matches(FIELD) === true

export default defineNuxtPlugin(() => {
  const isPhone = navigator.userAgent.includes('iPhone')
  if (isPhone) keepScale()
  /* Условие — в скрипте: в стилях `display-mode` у значка не срабатывает. */
  const isInstalled = matchMedia('(display-mode: standalone)').matches
  if (isInstalled) addStatusStrip()

  const viewport = globalThis.visualViewport
  if (!viewport) return
  const root = document.documentElement
  const isPhoneApp = isPhone && isInstalled
  let keyboards = isPhoneApp ? readKeyboards() : {}
  let isTurned = isPhoneApp && wasTurned()
  let leftAt = Number.NEGATIVE_INFINITY
  let settle: ReturnType<typeof setTimeout> | undefined

  function read(): void {
    const isTyping = isInField() || performance.now() - leftAt < SETTLE_MS
    const area = isTyping ? visibleAreaOf(viewport!, root.clientHeight, isTurned ? keyboards : undefined) : null
    const styles = area && {
      '--view-top': `${String(area.top)}px`,
      '--view-h': `${String(area.height)}px`,
      /* Полоску внизу экрана клавиатура закрывает. */
      '--safe-bottom': '0px',
    }
    for (const name of ['--view-top', '--view-h', '--safe-bottom'] as const) {
      if (styles) root.style.setProperty(name, styles[name])
      else root.style.removeProperty(name)
    }
  }
  /* Окно под клавиатурой стало ниже, а прокрутка в нём прежняя: поле, на которое нажали, осталось бы за его нижним краем. */
  let shownHeight = ''
  /* Повёрнутый iPhone считает закрытой одну полоску над клавишами и страницу к полю не сдвигает. Каркас и окна стоят на видимой части сами, а
     странице без них (вход) прокручиваться некуда: даём запас снизу. Один раз на поле — дальше человек листает сам. */
  let revealed: Element | null = null
  function revealField(): void {
    const field = document.activeElement
    const height = Number.parseFloat(root.style.getPropertyValue('--view-h'))
    /* Назвал верную высоту — значит, и к полю сдвинул сам. */
    const isWrong = viewport!.height - height > 1
    if (!isInField() || field === null || !isWrong) {
      revealed = null
      document.body.style.paddingBottom = ''
      return
    }
    if (field === revealed) return
    revealed = field
    const box = field.getBoundingClientRect()
    const top = box.top - (viewport!.pageTop - scrollY)
    if (top + box.height <= height) return
    document.body.style.paddingBottom = `${String(root.clientHeight - height)}px`
    scrollBy({ top: top + box.height / 2 - height / 2, behavior: 'instant' })
  }
  function onSettled(): void {
    /* Не на каждом событии: в памяти осталась бы высота посреди закрытия. */
    if (isPhoneApp && !isTurned && isInField()) {
      const known = rememberKeyboard(keyboards, viewport!, root.clientHeight)
      if (known !== keyboards) save(() => localStorage, KEYBOARDS, JSON.stringify(known))
      keyboards = known
    }
    read()
    const height = root.style.getPropertyValue('--view-h')
    if (height !== '' && height !== shownHeight) document.activeElement?.scrollIntoView({ block: 'nearest' })
    shownHeight = height
    if (isTurned) revealField()
  }
  function onChange(): void {
    read()
    clearTimeout(settle)
    settle = setTimeout(onSettled, SETTLE_MS)
  }

  if (isPhoneApp) {
    matchMedia('(orientation: portrait)').addEventListener('change', () => {
      isTurned = true
      save(() => sessionStorage, TURNED, '1')
    })
  }
  viewport.addEventListener('resize', onChange)
  viewport.addEventListener('scroll', onChange)
  document.addEventListener('focusin', onChange)
  document.addEventListener('focusout', () => {
    leftAt = performance.now()
    onChange()
  })
})
