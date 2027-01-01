/* WHAT ONLY A PHONE SHOWS: pages in a shell that break under a finger, a keyboard, a turn or the edges of the screen, and one that does not. */
import type { StandPage } from './server.ts'

export interface HeldDefect extends StandPage {
  rule: string
  /** The keyboard a stand-in for the phone can draw does not push the page: only the real one shows it. */
  isReal?: true
}

const VIEWPORT = 'width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1'
const EDGES = 'env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
const FIELD = 'width:200px;font-size:16px'

/* As the package holds it: fixed, inside the edges, as tall as the keyboard leaves. */
const shell = (body: string, { header = 'Заявки', foot = '', style = `padding:0 ${EDGES}` } = {}): string => `
<style>html,body{height:100%;overflow:hidden;overscroll-behavior:none}</style>
<div id="shell" style="position:fixed;left:0;right:0;top:var(--top,0px);height:var(--height,100dvh);display:flex;flex-direction:column;box-sizing:border-box;${style}">
  <header style="flex:none;padding:12px;border-bottom:1px solid #999"><h1 style="margin:0;font-size:20px">${header}</h1></header>
  <main style="flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:12px">${body}</main>${foot}
</div>`

/** Goes into the page as text: keeps the shell in the part the keyboard leaves. */
const follow = (): void => {
  const fit = (): void => {
    const view = visualViewport!
    const isTyping = document.activeElement?.matches('input') === true
    /* A Home Screen app that has been turned tells only of the strip over the keys. */
    const usual = innerHeight > innerWidth ? 400 : 240
    const height = innerHeight - view.height < 100 ? innerHeight - usual : view.height
    for (const [name, value] of [
      ['--top', view.offsetTop],
      ['--height', height],
    ] as const) {
      if (isTyping) document.documentElement.style.setProperty(name, `${String(value)}px`)
      else document.documentElement.style.removeProperty(name)
    }
    if (isTyping) document.activeElement!.scrollIntoView({ block: 'nearest' })
  }
  for (const name of ['resize', 'scroll']) visualViewport!.addEventListener(name, fit)
  for (const name of ['focusin', 'focusout']) document.addEventListener(name, fit)
}

const LINES = Array.from({ length: 30 }, (_, index) => `<p>Заявка на доставку, строка ${String(index + 1)}</p>`).join(
  '',
)
const LOW_FIELD = `${LINES}<label>Комментарий <input style="${FIELD}"></label>`

export const HELD: Record<string, HeldDefect> = {
  '/held-tall': {
    rule: 'страницу можно сдвинуть',
    viewport: VIEWPORT,
    html: `${shell('<p>Минск, проспект Победителей</p>').replace('overflow:hidden;', '')}<p style="margin-top:110vh">Забытый хвост под оболочкой</p>`,
  },
  '/held-drag': {
    rule: 'страницу можно сдвинуть',
    isReal: true,
    viewport: VIEWPORT,
    html: shell('<p>Брест, улица Советская</p>')
      .replace('overscroll-behavior:none', '')
      .replace('overflow:hidden;', ''),
  },
  '/held-edge': {
    rule: 'под краем экрана',
    viewport: VIEWPORT,
    html: shell('<p>Гомель, улица Ильича</p>', {
      style: '',
      foot: '<footer style="flex:none;display:flex;justify-content:space-between"><span>Итого 12 заявок</span><span>Всё отгружено</span></footer>',
    }),
  },
  '/held-field': {
    rule: 'поле под клавиатурой',
    viewport: VIEWPORT,
    html: shell(LOW_FIELD),
    /* Holds the page at its top, whatever the phone does to show the field. */
    script: () => {
      const back = (): void => {
        scrollTo(0, 0)
        document.querySelector('main')!.scrollTop = 0
      }
      for (const name of ['resize', 'scroll']) visualViewport!.addEventListener(name, back)
      document.addEventListener('focusin', back)
    },
  },
  '/held-header': {
    rule: 'шапка уехала за экран',
    isReal: true,
    viewport: VIEWPORT,
    html: shell('<p>Витебск, улица Ленина</p>', {
      foot: `<footer style="flex:none;padding:12px"><label>Сообщение <input style="${FIELD}"></label></footer>`,
    }),
  },
  '/held-window': {
    rule: 'окно срезано клавиатурой',
    viewport: VIEWPORT,
    html: `${shell('<button id="open">Новая заявка</button>')}<div id="place"></div>`,
    script: () =>
      kit.popover(`<div role="dialog" aria-label="Новая заявка" style="position:fixed;inset:0;display:flex;flex-direction:column;justify-content:space-between;padding:40px 70px;background:#fff">
        <form style="display:contents"><label>Название <input style="width:200px;font-size:16px"></label><button type="submit" style="width:120px">Сохранить</button></form>
      </div>`),
  },
  '/held-send': {
    rule: 'кнопка отправки под клавиатурой',
    viewport: VIEWPORT,
    html: shell(`<label>Название <input form="new" style="${FIELD}"></label>`, {
      foot: '<form id="new" style="flex:none;padding:12px 24px"><button type="submit">Создать</button></form>',
    }),
  },
  '/held-short': {
    rule: 'пусто над клавиатурой',
    viewport: VIEWPORT,
    html: shell(`<label>Название <input style="${FIELD}"></label>`),
    /* As a device says that takes the keys off twice. */
    script: () => {
      const root = document.documentElement
      document.addEventListener('focusin', () => root.style.setProperty('--height', '25dvh'))
      document.addEventListener('focusout', () => root.style.removeProperty('--height'))
    },
  },
  '/held-zoom': {
    rule: 'страница осталась увеличенной',
    isReal: true,
    viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
    html: shell('<label>Поиск <input style="width:200px;font-size:12px"></label>'),
    script: follow,
  },
  '/held-stuck': {
    rule: 'раскладка не вернулась',
    viewport: VIEWPORT,
    html: shell(`<label>Название <input style="${FIELD}"></label>`),
    /* Makes room for the keys and does not take it back. */
    script: () => {
      const root = document.documentElement
      document.addEventListener('focusin', () => root.style.setProperty('--height', '45dvh'))
    },
  },
  '/held-focus': {
    rule: 'фокус в поле без нажатия',
    viewport: VIEWPORT,
    html: shell(`<label>Поиск <input id="search" style="${FIELD}"></label>`),
    script: () => kit.$('search').focus(),
  },
  '/held-turned': {
    rule: 'раскладка не вернулась',
    viewport: VIEWPORT,
    html: shell('<p>Могилёв, улица Первомайская</p>'),
    script: () =>
      matchMedia('(orientation: landscape)').addEventListener('change', () =>
        document.querySelector('header')!.style.setProperty('padding', '40px 12px'),
      ),
  },
}

/** Everything the pages above do wrong, done right. */
export const HELD_CORRECT: Record<string, StandPage> = {
  '/ok-held': {
    viewport: VIEWPORT,
    html: `${shell(`<button id="open">Новая заявка</button>${LOW_FIELD}`, { header: 'Отгрузки' })}<div id="place"></div>`,
    script: follow,
  },
  /* A page that scrolls itself: its bar sticks, its lines pass the corners of the screen on their way, a column at the side is as high as the window. */
  '/ok-held-page': {
    viewport: VIEWPORT,
    html: `<style>body{margin:0}p{margin:0;line-height:20px}</style>
      <header style="position:sticky;top:0;box-sizing:border-box;padding:12px max(24px, env(safe-area-inset-right)) 12px max(24px, env(safe-area-inset-left));background:#fff"><h1 style="margin:0;font-size:20px">Компания</h1></header>
      <main style="display:flex;gap:8px;padding:0 env(safe-area-inset-right) 60px max(4px, env(safe-area-inset-left))">
        <div style="flex:1;font-size:14px"><label>Поиск <input style="width:150px;font-size:16px"></label>${LINES}${LINES}${LINES}</div>
        <nav style="position:sticky;top:60px;align-self:flex-start;width:110px;height:80vh;background:#eef">Разделы</nav>
      </main>`,
    /* As a phone may leave it: the bar stands where it stood, and the page does not. */
    script: () => document.addEventListener('focusout', () => scrollTo(0, 300)),
  },
  /* A form that says what was left empty makes room for the words. */
  '/ok-held-complaint': {
    viewport: VIEWPORT,
    html: shell(
      `<form><label>Почта <input id="mail" style="${FIELD}"></label><div id="complaint"></div><button type="button">Отмена</button></form>`,
      {
        header: 'Новый человек',
      },
    ),
    script: () =>
      kit.$('mail').addEventListener('blur', () => {
        document.querySelector('#complaint')!.innerHTML = '<p data-slot="error" style="margin:8px 0">Укажите почту</p>'
      }),
  },
}
