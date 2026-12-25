/* Pages for the phone width at the end of a test: right on a computer, and on a phone only what a phone shows. */
import type { StandPage } from './server.ts'

/* Lists what the server holds, so a test may answer for it; with `data-popup`, its button opens a popup. */
const listed = (title: string, popup = ''): StandPage => ({
  html: `<main><h1>${title}</h1><div id="list">Загрузка…</div><button id="more" ${popup}>Подробнее</button></main>`,
  script: async () => {
    if (kit.$('more').dataset.popup !== undefined) {
      kit.anchored(
        'more',
        '<div role="dialog" aria-label="Сведения" style="width:200px;background:#fff;border:1px solid"><button>Отмена</button></div>',
      )
    }
    const rows = await kit.get('/api/verylongwordverylongwordverylongwordverylongword')
    kit.show('list', rows.map(({ name }) => `<p style="white-space:nowrap">${name}</p>`).join(''))
  },
})

export const PHONE_PASS: Record<string, StandPage> = {
  /* The button is at the far end of a table wider than a phone: on a computer everything fits. */
  '/desk-popup': {
    html: '<main><h1>Заявки</h1><div style="overflow-x:auto"><table style="width:900px"><tbody><tr><td>№ 42</td><td style="text-align:right"><button id="more">Подробнее</button></td></tr></tbody></table></div></main>',
    script: () =>
      kit.anchored(
        'more',
        '<div role="dialog" aria-label="Сведения" style="width:200px;background:#fff;border:1px solid"><button>Отмена</button></div>',
      ),
  },
  /* A bar as wide as the visible part of the window, as with an on-screen keyboard. */
  '/desk-keyboard': {
    html: '<main><h1>Переписка</h1><p>Здравствуйте, доставка завтра.</p></main><div id="bar" style="position:fixed;left:0;bottom:0;display:flex;justify-content:flex-end;background:#eee"><button>Отправить</button></div>',
    script: () => {
      const size = (): void => {
        kit.$('bar').style.width = `${visualViewport!.width}px`
      }
      visualViewport!.addEventListener('resize', size)
      size()
      void fetch('/api/seen', { method: 'POST' })
      const foreign = new URLSearchParams(location.search).get('foreign')
      if (foreign !== null) fetch(foreign, { mode: 'no-cors' }).catch(() => {})
    },
  },
  /* Two buttons that fit a phone, unless the sides of a turned one eat into it. */
  '/desk-insets': {
    html: '<style>.act{opacity:0} main:hover .act{opacity:1}</style><main style="padding:0 env(safe-area-inset-right) 0 env(safe-area-inset-left)"><h1>Согласие</h1><div style="display:flex;gap:8px"><button style="flex:none;width:180px">Разрешить</button><button style="flex:none;width:180px">Отказать</button></div><button class="act" aria-label="Подробности" style="width:40px;height:40px">?</button></main>',
    script: () => {
      document.querySelector('meta[name=viewport]')!.setAttribute('content', 'width=device-width, viewport-fit=cover')
    },
  },
  /* What a click reveals is wider than a phone. */
  '/desk-reveal': {
    html: '<main><h1>Отчёт за месяц</h1><button id="show">Показать разбивку</button><div id="place" style="overflow:hidden"></div></main>',
    script: () =>
      kit.on('show', 'click', () => {
        kit.show(
          'place',
          '<div style="display:flex;gap:8px"><button style="flex:none;width:300px">Выгрузить разбивку</button><button style="flex:none;width:200px">Отправить</button></div>',
        )
      }),
  },
  '/desk-hover': {
    html: '<style>.act{opacity:0} tr:hover .act{opacity:1}</style><main><h1>Склады</h1><table><tbody><tr><td>Минск</td><td><button class="act" aria-label="Удалить склад" style="width:40px;height:40px">×</button></td></tr></tbody></table></main>',
  },
  '/desk-hover-touch': {
    html: '<style>.act{opacity:0} tr:hover .act{opacity:1} @media (hover: none){.act{opacity:1}}</style><main><h1>Склады</h1><table><tbody><tr><td>Брест</td><td><button class="act" aria-label="Удалить склад" style="width:40px;height:40px">×</button></td></tr></tbody></table></main>',
  },
  '/desk-mocked': listed('Очередь отгрузки'),
  '/desk-mocked-popup': listed('Очередь приёмки', 'data-popup'),
}
