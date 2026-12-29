/* Pages needed to crawl a whole portal: home, a card opened by link, sign-in, roles, session. */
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
  /* The last button in the row is not a menu but a delete without confirmation. */
  '/clients': {
    html: '<main><h1>Клиенты</h1><table><tbody><tr><td>Анна Ковалёва</td><td><button id="remove">Удалить</button></td></tr></tbody></table></main>',
    script: () => kit.on('remove', 'click', () => kit.save().catch(() => {})),
  },
  /* A fork: it has no page of its own. */
  '/fork': {
    html: '<main><h1>Сейчас откроем</h1></main>',
    script: () => location.replace('/ok-lists'),
  },
  /* A long page of cards, as a dashboard draws them: each card has a body of its own. */
  '/ok-cards': {
    html: `<style>html, body { height: auto; margin: 0 } body { overflow: hidden }</style>
      <div style="position:fixed;inset:0;display:flex;flex-direction:column">
        <h1 style="margin:8px">Карточка договора</h1>
        <main data-slot="body" style="flex:1;overflow-y:auto;padding:16px">${Array.from(
          { length: 12 },
          (_, index) => `<section data-slot="body" style="height:800px">Раздел ${index + 1}</section>`,
        ).join('')}</main>
      </div>`,
  },
  /* A list grouped by city: the first row heads a group, and a card is behind a button of a data row. */
  '/stock-grouped': {
    html: `<main><h1>Склад по городам</h1><table><tbody>
      <tr><td><button id="fold">Склад Минск</button></td><td></td><td></td></tr>
      <tr><td><input type="checkbox" aria-label="Выбрать"></td><td>Стол</td><td><button id="view">Смотреть</button></td></tr>
    </tbody></table></main>`,
    script: () => kit.on('view', 'click', () => (location.href = '/orders/42')),
  },
  /* A drag handle takes the first cell, drawn without a button. */
  '/stock-drag': {
    html: `<main><h1>Статусы склада</h1><table><tbody><tr id="row" tabindex="0" style="cursor:pointer">
      <td><span style="display:inline-block;width:24px;cursor:move">⠿</span></td><td>Новый</td>
    </tr></tbody></table></main>`,
    script: () =>
      kit.$('row').addEventListener('click', (event) => {
        if (!(event.target as Element).closest('td:first-child')) location.href = '/orders/42'
      }),
  },
  /* Forwards a signed-in user; a guest is sent to sign in, and that is not where the page leads. */
  '/do': {
    html: '<main><h1>Открываем счета</h1></main>',
    script: () => location.replace(document.cookie.includes('role=') ? '/ok-lists' : '/auth/signin?redirect=/ok-lists'),
  },
  '/orders/42': { html: '<main><h1>Заказ</h1><p>Итого: NaN BYN</p></main>' },
  /* It writes what it shows into the query of its address, and is the same page. */
  '/salary': {
    html: '<main><h1>Премии отдела</h1><ul id="list">Загрузка…</ul></main>',
    script: () => {
      history.replaceState({}, '', '?month=2026-12')
      kit.live('list', '/api/salary')
    },
  },
  /* Redirects a signed-in user to the home page. */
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
      history.replaceState({}, '', '?week=52')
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
  /* The content is in a flex row and a flex column, centered: that is how a login page is laid out. An injected
     defect would shrink to zero in them. */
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
  /* A project-wide style hides the self-test's own defect: the self-test must notice this. */
  '/blinding': {
    html: '<style>button { opacity: 1 !important }</style><main><h1>Настройки портала</h1><p>Название и адрес.</p></main>',
  },
}
