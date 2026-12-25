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
  /* Общий стиль проекта не даёт увидеть свою же поломку: самопроверка обязана это заметить. */
  '/blinding': {
    html: '<style>button { opacity: 1 !important }</style><main><h1>Настройки портала</h1><p>Название и адрес.</p></main>',
  },
}
