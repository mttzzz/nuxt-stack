import { defineNuxtPlugin } from 'nuxt/app'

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

/* По этой полосе iOS красит строку состояния у значка на экране «Домой». Каркас во весь экран прежний цвет не меняет, и после смены темы
   над белой страницей оставалась бы тёмная полоса. Условие — в скрипте: в стилях `display-mode` у значка не срабатывает. */
function addStatusStrip(): void {
  const strip = document.createElement('div')
  strip.className = 'nuxt-stack-status-strip'
  strip.setAttribute('aria-hidden', 'true')
  document.body.append(strip)
}

export default defineNuxtPlugin(() => {
  const isInstalled = matchMedia('(display-mode: standalone)').matches
  if (isInstalled) addStatusStrip()

  const viewport = globalThis.visualViewport
  if (!viewport) return
  const root = document.documentElement
  const isPhoneApp = isInstalled && navigator.userAgent.includes('iPhone')
  let keyboards = isPhoneApp ? readKeyboards() : {}
  let isTurned = isPhoneApp && wasTurned()
  let leftAt = Number.NEGATIVE_INFINITY
  let settle: ReturnType<typeof setTimeout> | undefined

  function read(): void {
    const isTyping = document.activeElement?.matches(FIELD) === true || performance.now() - leftAt < SETTLE_MS
    if (isPhoneApp && isTyping && !isTurned) {
      const known = rememberKeyboard(keyboards, viewport!, root.clientHeight)
      if (known !== keyboards) save(() => localStorage, KEYBOARDS, JSON.stringify(known))
      keyboards = known
    }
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
  function onChange(): void {
    read()
    clearTimeout(settle)
    settle = setTimeout(read, SETTLE_MS)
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
