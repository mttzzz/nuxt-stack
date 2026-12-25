/* Страницы, которые нужны обходу целого портала: главная, карточка по ссылке, вход, роли, сессия. */
import type { StandPage } from './server.ts'

export const PORTAL: Record<string, StandPage> = {
  '/': {
    html: '<main><h1>Главная страница</h1><nav><a href="/ok-lists">Клиенты</a> <a href="/orders">Заказы</a></nav></main>',
  },
  '/orders': {
    html: `<main><h1>Заказы</h1><table><tbody><tr id="row" tabindex="0" style="cursor:pointer"><td>№ 42</td><td>Стол</td></tr></tbody></table></main>`,
    script: () => kit.$('row').addEventListener('click', () => (location.href = '/orders/42')),
  },
  /* The way to a card the first time: its code is loaded, and only then the address changes. */
  '/stock-slow': {
    html: '<main><h1>Склад</h1><table><tbody><tr id="row" tabindex="0" style="cursor:pointer"><td>№ 42</td><td>Стол</td></tr></tbody></table></main>',
    script: () =>
      kit.$('row').addEventListener('click', () => {
        const code = document.createElement('script')
        code.src = '/card-code.js'
        code.addEventListener('load', () => (location.href = '/orders/42'))
        document.head.append(code)
      }),
  },
  /* The first cell unfolds the row, any other opens the card. */
  '/stock': {
    html: '<main><h1>Склад</h1><table><tbody><tr id="row" tabindex="0" style="cursor:pointer"><td><button id="unfold" aria-label="Развернуть" style="width:40px;height:40px">+</button></td><td>Стол</td></tr></tbody></table></main>',
    script: () => {
      kit.on('unfold', 'click', (event) => event.stopPropagation())
      kit.$('row').addEventListener('click', () => (location.href = '/orders/42'))
    },
  },
  /* The shell is taken out of the flow and scrolls inside, as a Nuxt UI dashboard does. */
  '/pale-below': {
    html: `<style>html, body { height: auto; margin: 0 } body { overflow: hidden }</style>
      <div style="position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden">
        <h1 style="margin:8px">Карточка договора</h1>
        <main style="flex:1;overflow-y:auto;padding:16px">
          <p>Адрес и телефон</p><div style="height:1400px"></div><p style="color:#fdfdfd">Срок поставки две недели</p>
        </main>
      </div>`,
  },
  '/no-zoom': {
    html: '<main><h1>Карта склада</h1><p>Адрес и телефон.</p></main>',
    script: () =>
      document.querySelector('meta[name=viewport]')!.setAttribute('content', 'width=device-width, maximum-scale=1'),
  },
  '/no-zoom-dark': {
    html: '<main><h1>Карта завода</h1><p>Адрес и телефон.</p></main>',
    script: () => {
      document.documentElement.className = 'dark-page light'
      document.querySelector('meta[name=viewport]')!.setAttribute('content', 'width=device-width, maximum-scale=1')
    },
  },
  /* Последняя кнопка строки — не меню, а удаление без вопроса. */
  '/clients': {
    html: '<main><h1>Клиенты</h1><table><tbody><tr><td>Анна Ковалёва</td><td><button id="remove">Удалить</button></td></tr></tbody></table></main>',
    script: () => kit.on('remove', 'click', () => kit.save().catch(() => {})),
  },
  /* Развилка: своей страницы нет. */
  '/fork': {
    html: '<main><h1>Сейчас откроем</h1></main>',
    script: () => location.replace('/ok-lists'),
  },
  '/orders/42': { html: '<main><h1>Заказ</h1><p>Итого: NaN BYN</p></main>' },
  '/salary': {
    html: '<main><h1>Премии отдела</h1><ul id="list">Загрузка…</ul></main>',
    script: () => kit.live('list', '/api/salary'),
  },
  /* Вошедшего уводит на главную. */
  '/auth/signin': {
    html: '<main><h1>Вход на портал</h1><p>Введите почту, пришлём код.</p></main>',
    script: () => {
      if (document.cookie.includes('role=')) location.replace('/')
    },
  },
  '/session-kick': {
    html: '<main><h1>Моя смена</h1><ul id="list">Загрузка…</ul></main>',
    script: async () => {
      kit.live('list', '/api/clients')
      const { ok } = await fetch('/api/auth/get-session')
      if (!ok) location.href = '/auth/signin'
    },
  },
  '/session-stay': {
    html: '<main><h1>Моя неделя</h1><ul id="list">Загрузка…</ul><p id="said" role="status"></p></main>',
    script: async () => {
      kit.live('list', '/api/clients')
      const { ok } = await fetch('/api/auth/get-session')
      if (!ok) kit.show('said', 'Сервис временно недоступен')
    },
  },
  /* Turns a manager away, and refuses the request on the way out. */
  '/payroll': {
    html: '<main><h1>Начисления отдела</h1><ul id="list">Загрузка…</ul></main>',
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.get('/api/salary')))
      } catch {
        location.href = '/ok-lists'
      }
    },
  },
  /* No light and dark here, so no theme can be foreign, and the self-check must not wait for one. */
  '/ok-themeless': {
    html: '<main><h1>Сайт завода</h1><p>Адрес и телефон отдела продаж.</p></main>',
    script: () => document.documentElement.removeAttribute('class'),
  },
  /* Содержимое — в ряду и в столбце флекса, посередине: так верстают вход. Вставленная поломка сжалась бы в них до нуля. */
  '/ok-row': {
    html: `<main style="display:flex;align-items:center;justify-content:center;min-height:90vh">
      <div style="flex:none;width:280px;padding:16px;border:1px solid #999"><h1>Вход в помощника</h1><p>Откройте портал из чата.</p></div>
    </main>`,
  },
  '/ok-column': {
    html: `<main style="position:relative;display:flex;flex-direction:column;align-items:center;min-height:90vh;overflow-x:clip">
      <div style="position:fixed;inset:0;background:#fafafa" aria-hidden="true"></div>
      <div style="position:relative;z-index:1;padding-top:18vh"><h1>Вход в портал</h1><p>Введите почту, пришлём код.</p></div>
    </main>`,
  },
  /* Общий стиль проекта не даёт увидеть свою же поломку: самопроверка обязана это заметить. */
  '/blinding': {
    html: '<style>button { opacity: 1 !important }</style><main><h1>Настройки портала</h1><p>Название и адрес.</p></main>',
  },
}
