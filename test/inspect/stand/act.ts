/* DEFECTS THAT SHOW ONLY IF SOMETHING IS DONE WITH THE PAGE, and the same things done right. The script goes into the page as text: of the
   module it sees only `kit`. */
import type { Defect } from './look.ts'

export interface Acted extends Defect {
  /** The inspection step that catches this defect. */
  step: string
  script?: () => unknown
}

const page = (title: string, body: string): string => `<main><h1>${title}</h1>${body}</main>`
const LIST = '<ul id="list">Загрузка…</ul>'
const FORM = `<form id="form">
  <label>Название <input id="name" name="name"></label><button id="send" type="submit">Сохранить</button><p id="said" role="alert"></p>
</form>`
const SEARCH = `<input id="search" type="search" placeholder="Поиск клиента" style="width:240px;padding-right:40px">
<table><tbody id="rows"></tbody></table>`
const ICON =
  '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M4 8h8M6 12h4" stroke="#111"/></svg>'
const opener = (name: string): string =>
  `<button id="open" aria-haspopup="dialog" aria-label="${name}">${ICON}</button><div id="place"></div>`
const BOTTOM_BUTTON = '<button style="position:fixed;bottom:16px;right:16px">Отправить</button>'

/** A loading screen of CSS alone, with these delays of its words. */
const SLOW_WORDS = (first: string, second: string): string => `<main id="place">
  <style>@keyframes come { from { visibility: hidden } } @keyframes turn { to { rotate: 1turn } }</style>
  <i style="display:block;width:24px;height:24px;border:2px solid;animation:turn 1s linear infinite"></i>
  <p style="animation:come .2s ${first} both">Загрузка идёт дольше обычного.</p>
  <p style="animation:come .2s ${second} both">Связи с сервером всё ещё нет, обновите страницу.</p>
</main>`

const READS: Record<string, Acted> = {
  '/silent-list': {
    step: 'сбои чтения',
    rule: 'сбой: выдан за пустоту',
    html: page('Список складов', LIST),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.read('/api/stores')))
      } catch {
        kit.show('list', 'Данные не найдены')
      }
    },
  },
  '/silent-one': {
    step: 'сбои чтения',
    rule: 'сбой одного запроса: молчит',
    html: page('Карточка договора', `${LIST}<section id="debts"></section>`),
    script: async () => {
      kit.live('list', '/api/contract')
      try {
        kit.show('debts', `<h2>Долг клиента</h2><ul>${kit.items(await kit.read('/api/debts'))}</ul>`)
      } catch {
        /* silent */
      }
    },
  },
  '/hang': {
    step: 'сбои чтения',
    rule: 'сбой: молчит',
    html: page('Отчёт за месяц', '<ul id="list" aria-busy="true">Загрузка…</ul>'),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.get('/api/report')))
      } catch {
        kit.show('list', '<li role="alert">Не удалось загрузить</li>')
      }
      kit.$('list').removeAttribute('aria-busy')
    },
  },
  /* The failure is named, and next to it the list says it is empty. */
  '/lie-beside': {
    step: 'сбои чтения',
    rule: 'сбой: выдан за пустоту',
    html: page('Заказы склада', `${LIST}<p id="empty"></p>`),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.read('/api/orders')))
      } catch {
        kit.show('list', '<li role="alert">Не удалось загрузить</li>')
        kit.show('empty', 'Заказы не найдены')
      }
    },
  },
  /* Text of the colour of its background: axe calls it undecided, not wrong. */
  '/white-text': {
    step: 'телефон',
    rule: 'не прочесть',
    html: page('Профиль', '<p style="color:#fff">Действие невозможно отменить</p>'),
  },
  '/tech-read': {
    step: 'сбои чтения',
    rule: 'сбой: технический текст',
    html: page('Склады области', LIST),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.read('/api/stores')))
      } catch {
        kit.show('list', '<li role="alert">[GET] "/api/stores": 500 Internal Server Error</li>')
      }
    },
  },
  '/blank': {
    step: 'сбои чтения',
    rule: 'сбой: пустой экран',
    html: page('Отчёт за год', LIST),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.read('/api/report')))
      } catch {
        document.body.innerHTML = ''
      }
    },
  },
  /* Something moves there, and the words come when nobody is waiting any more. */
  '/blank-moving': {
    step: 'сбои чтения',
    rule: 'сбой: пустой экран',
    html: SLOW_WORDS('120s', '300s'),
    script: () => kit.instead('/api/report'),
  },
  '/hammer': {
    step: 'сбои чтения',
    rule: 'сбой: долбит сервер',
    html: page('Сводка смены', LIST),
    script: () => {
      const load = async () => {
        try {
          kit.show('list', kit.items(await kit.read('/api/shift')))
        } catch {
          kit.show('list', '<li role="alert">Не удалось загрузить</li>')
          kit.after(2_000, load)
        }
      }
      return load()
    },
  },
  '/no-heal': {
    step: 'сбои чтения',
    rule: 'связь вернулась, а страница нет',
    html: page('Остатки на складе', LIST),
    script: async () => {
      try {
        kit.show('list', kit.items(await kit.read('/api/stock')))
      } catch {
        kit.show('list', '<li role="alert">Не удалось загрузить</li>')
      }
    },
  },
  '/stale-mute': {
    step: 'сбои чтения',
    rule: 'обновление упало: молчит',
    html: page('Остаток на счёте', '<div id="list"></div>'),
    script: () => {
      const load = async () => {
        try {
          kit.show('list', kit.items(await kit.read('/api/stores')))
        } catch {
          if (!kit.$('list').textContent) kit.show('list', 'Не удалось загрузить')
        }
      }
      kit.onReturn(load)
      return load()
    },
  },
  '/idle': {
    step: 'простой',
    rule: 'перечитывает в простое',
    html: page('Сообщения завода', LIST),
    script: () => {
      kit.live('list', '/api/inbox')
      kit.every(2_000, () => kit.get('/api/unread'))
    },
  },
  '/twice': {
    step: 'телефон',
    rule: 'запрос дважды',
    html: page('Сводка продаж', LIST),
    script: () => {
      kit.live('list', '/api/sales')
      return kit.read('/api/sales')
    },
  },
  '/refused': {
    step: 'телефон',
    rule: 'сервер отказал',
    html: page('Премии отдела', LIST),
    script: () => kit.live('list', '/api/refused'),
  },
  '/foreign': {
    step: 'телефон',
    rule: 'чужой адрес',
    html: page('Адреса на карте', '<p>Минск, проспект Победителей</p>'),
    script: () => fetch('https://maps.example.com/tiles.js').catch(() => {}),
  },
  '/throws': {
    step: 'телефон',
    rule: 'ошибка на странице',
    html: page('Склады', '<p>Минск</p>'),
    script: () => {
      throw new Error('взрыв на странице')
    },
  },
  '/console-error': {
    step: 'телефон',
    rule: 'ошибка в консоли',
    html: page('Склады', '<p>Минск</p>'),
    script: () => console.error('не хватает перевода'),
  },
  '/grey-text': {
    step: 'телефон',
    rule: 'контраст',
    html: page('Склады', '<p style="color:#999">Минск, проспект Победителей</p>'),
  },
  '/crash': {
    step: 'телефон',
    rule: 'вместо страницы — экран ошибки',
    html: page('Склады', '<p>Минск</p>'),
    script: () => kit.crash('list is not defined'),
  },
  '/crash-on-empty': {
    step: 'нет данных',
    rule: 'вместо страницы — экран ошибки',
    html: page('Последний клиент', '<p id="last"></p>'),
    script: async () => {
      const [last] = await kit.read('/api/clients')
      if (last === undefined) kit.crash('Cannot read properties of undefined')
      else kit.$('last').textContent = last.name
    },
  },
  '/crash-on-press': {
    step: 'кнопки',
    rule: 'вместо страницы — экран ошибки',
    html: page('Склады', '<button id="open">Показать все</button>'),
    script: () => kit.on('open', 'click', () => kit.crash('rows is not iterable')),
  },
  '/empty-undefined': {
    step: 'нет данных',
    rule: 'мусор в тексте',
    html: page('Последний клиент', '<p id="last"></p>'),
    script: async () => {
      const [last] = await kit.read('/api/clients')
      kit.$('last').textContent = `Клиент ${last?.name}`
    },
  },
  '/long-name': {
    step: 'длинные данные',
    rule: 'текст вылез из плашки',
    html: page('Клиенты', '<ul id="list" style="width:240px;padding:8px;border:1px solid;white-space:nowrap"></ul>'),
    script: () => kit.live('list', '/api/clients'),
  },
  '/many-rows': {
    step: 'много данных',
    rule: 'не долистать',
    html: '<div style="position:fixed;inset:0;overflow:hidden"><h1>Клиенты</h1><ul id="list"></ul><button>Добавить</button></div>',
    script: () => kit.live('list', '/api/clients'),
  },
  '/time-zone': {
    step: 'часовой пояс',
    rule: 'дата зависит от пояса',
    html: page('Карточка заказа', '<p id="date"></p>'),
    script: () => {
      kit.$('date').textContent = `Дата доставки ${new Date('2026-12-14T21:00:00Z').toLocaleDateString('ru-RU')}`
    },
  },
}

const WRITES: Record<string, Acted> = {
  '/double': {
    step: 'форма',
    rule: 'двойной щелчок: два запроса',
    html: page('Новая заявка', FORM),
    script: () =>
      kit.on('form', 'submit', async (event) => {
        event.preventDefault()
        await kit.save().catch(() => kit.show('said', 'Не удалось сохранить'))
      }),
  },
  '/mute-form': {
    step: 'форма',
    rule: 'отказ записи: молчит',
    html: page('Настройки портала', FORM),
    script: () => kit.form(() => kit.save().catch(() => {})),
  },
  '/erase-form': {
    step: 'форма',
    rule: 'отказ записи: набранное стёрто',
    html: page('Новое письмо', FORM),
    script: () =>
      kit.form(async () => {
        try {
          await kit.save()
        } catch {
          kit.$('name').value = ''
          kit.show('said', 'Не удалось сохранить')
        }
      }),
  },
  '/tech-write': {
    step: 'форма',
    rule: 'отказ записи: технический текст',
    html: page('Правка тарифа', FORM),
    script: () =>
      kit.form(() => kit.save().catch(() => kit.show('said', '[POST] "/api/save": 500 Internal Server Error'))),
  },
  '/spin': {
    step: 'форма',
    rule: 'отказ записи: кнопка крутится дальше',
    html: page('Правка адреса', FORM),
    script: () =>
      kit.form(async () => {
        kit.show('send', 'Сохранить <i class="animate-spin"></i>')
        kit.$('send').disabled = true
        await kit.save().catch(() => kit.show('said', 'Не удалось сохранить'))
      }),
  },
  '/write-leave': {
    step: 'форма',
    rule: 'отказ записи: страница ушла',
    html: page('Новый договор', FORM),
    script: () =>
      kit.form(async () => {
        await kit.save().catch(() => {})
        location.href = '/ok-lists'
      }),
  },
  '/close-dialog': {
    step: 'кнопки',
    rule: 'отказ записи: окно закрылось, набранное пропало',
    html: page('Справочник ролей', '<button id="open">Создать роль</button><div id="place"></div><p id="said"></p>'),
    script: () => {
      kit.popover(
        '<div role="dialog" aria-label="Новая роль"><label>Название <input></label><button id="send">Создать</button></div>',
      )
      kit.on('place', 'click', async ({ target }) => {
        if (target !== kit.$('send')) return
        kit.show('place', '')
        await kit.save().catch(() => kit.show('said', 'Не удалось создать роль'))
      })
    },
  },
  '/mute-dialog': {
    step: 'кнопки',
    rule: 'отказ записи: молчит',
    html: page('Города', '<button id="open" aria-haspopup="dialog">Добавить город</button><div id="place"></div>'),
    script: () => {
      kit.popover(
        '<div role="dialog" aria-label="Новый город"><label>Название <input></label><button id="send">Создать</button></div>',
      )
      kit.on('place', 'click', ({ target }) => (target === kit.$('send') ? kit.save().catch(() => {}) : undefined))
    },
  },
  /* The open dialog stands in the address: the page is the same, and what is in the dialog is inspected. */
  '/dialog-address': {
    step: 'кнопки',
    rule: 'не прочесть',
    html: page('Пропуска', '<button id="open">Выписать пропуск</button><div id="place"></div>'),
    script: () => {
      kit.on('open', 'click', () => history.replaceState({}, '', '?create=1'))
      kit.popover(`<div role="dialog" aria-label="Новый пропуск" style="background:#fff">
        <p style="color:#e5e5e5">Пропуск действует один день.</p><button>Нет</button>
      </div>`)
    },
  },
  '/dialog-stuck': {
    step: 'кнопки',
    rule: 'вечная загрузка',
    html: page('Акты сверки', '<button id="open">Показать акты</button><div id="place"></div>'),
    script: () =>
      kit.popover(
        '<div role="dialog" aria-label="Акты"><ul aria-busy="true" style="width:200px;height:80px"></ul></div>',
      ),
  },
  '/pale-dialog': {
    step: 'кнопки',
    rule: 'не прочесть',
    html: page('Активные сеансы', '<button id="open">Завершить сеанс</button><div id="place"></div>'),
    script: () =>
      kit.popover(`<div role="dialog" aria-label="Завершение сеанса" style="background:#fff">
        <p style="color:#e5e5e5">Завершить этот сеанс? Придётся войти снова.</p><button>Нет</button>
      </div>`),
  },
  '/offline-queue': {
    step: 'форма без сети',
    rule: 'без сети: запись ушла сама, когда сеть вернулась',
    html: page('Новый платёж', FORM),
    script: () =>
      kit.form(async () => {
        if (!navigator.onLine) await new Promise((resolve) => addEventListener('online', resolve, { once: true }))
        await kit.save().catch(() => kit.show('said', 'Не удалось отправить'))
      }),
  },
  '/offline-mute': {
    step: 'форма без сети',
    rule: 'без сети: молчит',
    html: page('Отзыв о доставке', FORM),
    script: () =>
      kit.form(() =>
        kit.save().catch(({ message }: Error) => {
          if (message === '500') kit.show('said', 'Не удалось отправить')
        }),
      ),
  },
  '/offline-tech': {
    step: 'форма без сети',
    rule: 'без сети: технический текст',
    html: page('Новый склад', FORM),
    script: () => kit.form(() => kit.save().catch(({ message }: Error) => kit.show('said', message))),
  },
  '/offline-spin': {
    step: 'форма без сети',
    rule: 'без сети: кнопка крутится дальше',
    html: page('Новый тип файла', FORM),
    script: () =>
      kit.form(async () => {
        kit.show('send', 'Сохранить <i class="animate-spin"></i>')
        await kit.save().catch(() => kit.show('said', 'Нет сети, проверьте интернет'))
      }),
  },
}

const INPUTS: Record<string, Acted> = {
  '/number-dot': {
    step: 'ввод',
    rule: 'число подменили',
    html: page('Сумма вывода', '<label>Сумма <input id="sum" inputmode="decimal" value="0"></label>'),
    script: () =>
      kit.on('sum', 'input', () => {
        kit.$('sum').value = kit.$('sum').value.replaceAll(/\D/gu, '')
      }),
  },
  '/number-wheel': {
    step: 'ввод',
    rule: 'колесо меняет число',
    html: page('Срок поставки', '<label>Дней <input id="days" type="number" step="any" value="7"></label>'),
    script: () =>
      kit.on('days', 'wheel', (event) => {
        event.preventDefault()
        if (document.activeElement === event.target) kit.$('days').value = String(Number(kit.$('days').value) - 1)
      }),
  },
  '/number-home': {
    step: 'ввод',
    rule: 'Home и End меняют число',
    html: page('Порог плана', '<label>Порог <input id="limit" role="spinbutton" aria-valuenow="7" value="7"></label>'),
    script: () =>
      kit.on('limit', 'keydown', (event) => {
        if (event.key !== 'Home') return
        event.preventDefault()
        kit.$('limit').value = '1'
      }),
  },
  '/field-strip': {
    step: 'ввод',
    rule: 'поле молча выбросило набранное',
    html: page('Новый клиент', '<label>Название <input id="name"></label>'),
    script: () =>
      kit.on('name', 'input', () => {
        kit.$('name').value = kit.$('name').value.replaceAll(/[^а-яё ]/giu, '')
      }),
  },
  '/year': {
    step: 'ввод',
    rule: 'год подменили',
    html: page(
      'Дата оплаты',
      '<div id="year" role="spinbutton" aria-label="Год" aria-valuenow="2026" tabindex="0" data-segment="year">2026</div>',
    ),
    script: () => {
      let typed = ''
      kit.on('year', 'focus', () => (typed = ''))
      kit.on('year', 'keydown', ({ key }) => {
        if (/\d/u.test(key)) typed = `${typed}${key}`.slice(-4)
        kit.show('year', typed)
      })
    },
  },
  /* The field takes the query on Enter or on leaving, and only then shows its cross — over the text. */
  '/search-cross-late': {
    step: 'поиск',
    rule: 'значок на тексте',
    html: page(
      'Клиенты склада',
      `<div style="position:relative;width:240px"><input id="search" type="search" placeholder="Поиск клиента" style="width:100%;box-sizing:border-box">
        <span id="cross" style="position:absolute;right:4px;top:4px"></span></div>
      <table><tbody id="rows"></tbody></table>`,
    ),
    script: () => {
      const search = kit.$('search')
      const load = async () =>
        kit.show('rows', kit.rows(await kit.get(`/api/table?q=${encodeURIComponent(search.value)}`)))
      kit.on('search', 'change', () => {
        kit.show(
          'cross',
          search.value
            ? '<button aria-label="Очистить" style="width:24px;height:24px;min-height:24px;padding:0">×</button>'
            : '',
        )
        void load()
      })
      return load()
    },
  },
  '/search-lost': {
    step: 'поиск',
    rule: '«Назад» потерял поиск',
    html: '<main></main>',
    script: () => kit.cardList({ isKept: false }),
  },
  '/search-dead': {
    step: 'поиск',
    rule: 'поиск не ищет',
    html: page('Типы договоров', SEARCH),
    script: async () => kit.show('rows', kit.rows(await kit.get('/api/table'))),
  },
  '/search-erase': {
    step: 'поиск',
    rule: 'набранное в поиске стёрто',
    html: page('Клиенты города', SEARCH),
    script: () => {
      const load = async () =>
        kit.show('rows', kit.rows(await kit.get(`/api/table?q=${encodeURIComponent(kit.$('search').value)}`)))
      let typed = 0
      kit.on('search', 'input', () => {
        const turn = (typed += 1)
        kit.after(300, async () => {
          if (turn !== typed) return
          await load()
          kit.$('search').value = ''
        })
      })
      return load()
    },
  },
  '/search-back': {
    step: 'поиск',
    rule: '«Назад»: адрес и поиск разошлись',
    html: page('Заявки клиентов', SEARCH),
    script: () => {
      const search = kit.$('search')
      const load = async () =>
        kit.show('rows', kit.rows(await kit.get(`/api/table?q=${encodeURIComponent(search.value)}`)))
      kit.on('search', 'input', () => {
        history.replaceState({}, '', `?q=${encodeURIComponent(search.value)}`)
        void load()
      })
      return load()
    },
  },
  '/search-forget': {
    step: 'поиск',
    rule: '«Назад» потерял поиск',
    html: page('Договоры года', SEARCH),
    script: () => {
      const search = kit.$('search')
      const load = async () =>
        kit.show('rows', kit.rows(await kit.get(`/api/table?q=${encodeURIComponent(search.value)}`)))
      history.replaceState({}, '', location.pathname)
      /* The browser itself brings the fields back, and a new component instance erases them. */
      addEventListener('pageshow', () => {
        search.value = ''
        void load()
      })
      kit.on('search', 'input', () => {
        history.replaceState({}, '', `?q=${encodeURIComponent(search.value)}`)
        void load()
      })
    },
  },
}

const HINTS: Record<string, Acted> = {
  '/icon-mute': {
    step: 'компьютер',
    rule: 'значок без подсказки',
    html: page('Заказы склада', `<button aria-label="Выгрузить заказы">${ICON}</button>`),
  },
  /* The words of the button are there, and nobody sees them. */
  '/icon-words-hidden': {
    step: 'компьютер',
    rule: 'значок без подсказки',
    html: page('Заказы города', `<button>${ICON}<span style="display:none">Выгрузить заказы</span></button>`),
  },
  '/icon-twice': {
    step: 'компьютер',
    rule: 'две подсказки у значка',
    html: page('Заказы области', `<button title="Выгрузить" aria-label="Выгрузить заказы">${ICON}</button>`),
    script: () => kit.hints(),
  },
}

const POPUPS: Record<string, Acted> = {
  /* The search of the whole portal: a button without `aria-haspopup`, and a hint that is whole on a computer. */
  '/palette-hint': {
    step: 'кнопки',
    rule: 'подсказка обрезана',
    html: page('Отчёты недели', '<button id="open">Поиск по порталу</button><div id="place"></div>'),
    script: () =>
      kit.popover(
        `<div role="dialog" aria-label="Поиск" style="position:fixed;top:120px;left:50%;translate:-50%;width:min(600px,100vw - 32px);background:#fff">
          <input type="search" aria-label="Поиск" placeholder="Страница, сотрудник, заказ, клиент или телефон" style="width:100%;box-sizing:border-box"></div>`,
      ),
  },
  '/list-leaves': {
    step: 'списки',
    rule: 'список увёл со страницы',
    html: page('Заказы недели', '<button id="open" aria-haspopup="menu">Действия</button>'),
    script: () => kit.on('open', 'click', () => (location.href = '/ok-lists')),
  },
  '/list-stuck': {
    step: 'списки',
    rule: 'список не закрыть клавишей Escape',
    html: page('Заказы месяца', opener('Добавить фильтр')),
    script: () =>
      kit.popover(
        '<div role="dialog" aria-labelledby="open" style="position:absolute;width:240px">Выберите поле</div>',
        {
          byEscape: false,
        },
      ),
  },
  '/list-nameless': {
    step: 'списки',
    rule: 'окно без имени',
    html: page('Заказы квартала', opener('Добавить фильтр')),
    script: () => kit.popover('<div role="dialog" style="position:absolute;width:240px">Выберите поле</div>'),
  },
  '/list-above': {
    step: 'списки',
    rule: 'список выше или ниже окна',
    html: page('Дата договора', opener('Открыть календарь')),
    script: () =>
      kit.popover(
        '<div role="dialog" aria-labelledby="open" style="position:fixed;top:-90px;left:16px;height:300px;width:240px;background:#fff">Декабрь</div>',
      ),
  },
  '/list-wide': {
    step: 'списки',
    rule: 'список за краем',
    html: page('Склад договора', opener('Выбрать склад')),
    script: () =>
      kit.popover(
        '<div role="dialog" aria-labelledby="open" style="position:fixed;top:120px;left:16px;height:200px;width:520px;background:#fff">Минск</div>',
      ),
  },
  '/tab-junk': {
    step: 'вкладки',
    rule: 'мусор в тексте',
    html: page(
      'Карточка клиента',
      `<div role="tablist"><button role="tab" aria-selected="true">Заказы</button><button id="money" role="tab" aria-selected="false">Деньги</button></div>
      <p id="panel">Заказов нет</p>`,
    ),
    script: () => kit.on('money', 'click', () => kit.show('panel', 'Итого: NaN BYN')),
  },
  '/keyboard': {
    step: 'клавиатура',
    rule: 'поле под клавиатурой',
    html: `<div style="position:fixed;inset:0;display:flex;flex-direction:column">
      <header style="height:56px">Переписка с заводом</header>
      <div style="flex:1;overflow:auto"><p>Здравствуйте, где наш заказ?</p></div>
      <input aria-label="Сообщение" style="margin:8px">
    </div>`,
  },
  '/toast-over': {
    step: 'новая версия',
    rule: 'уведомление закрыло кнопку',
    html: `<main style="height:90vh"><h1>Переписка</h1><p>Здравствуйте, оплата прошла.</p></main>${BOTTOM_BUTTON}<div id="toast"></div>`,
    script: () =>
      kit.every(60_000, async () => {
        if ((await kit.buildId()) === 'own') return
        kit.$('toast').style.cssText = 'position:fixed;inset:auto 0 0;height:60px;padding:16px;background:#eee'
        kit.show('toast', 'Вышла новая версия, обновите страницу')
      }),
  },
  '/toast-band': {
    step: 'новая версия',
    rule: 'пустота вокруг уведомления ловит нажатия',
    html: `<main style="height:90vh"><h1>Переписка</h1><p>Здравствуйте, оплата прошла.</p></main>${BOTTOM_BUTTON}<div id="toast"></div>`,
    script: () =>
      kit.every(60_000, async () => {
        if ((await kit.buildId()) === 'own') return
        kit.$('toast').style.cssText = 'position:fixed;inset:auto 0 80px;height:60px;padding-top:16px'
        kit.show('toast', '<div style="height:44px;background:#eee">Вышла новая версия, обновите страницу</div>')
      }),
  },
  '/caption-torn': {
    step: 'ширины',
    rule: 'подпись порвана',
    html: `<header style="display:flex;gap:8px;width:100%">
      <b style="flex:0 0 260px">Панель администратора</b><button style="flex:0 1 auto">Новый пользователь</button><button style="flex:none">Поиск</button>
    </header><main><h1>Устройства</h1></main>`,
  },
  '/gap': {
    step: 'телефон',
    rule: 'просвет над шапкой',
    html: page(
      'Журнал звонков',
      `<div style="height:60vh;overflow:auto"><table style="width:100%">
        <thead style="position:sticky;top:14px;background:#eef"><tr><th>Номер телефона</th><th>Когда</th></tr></thead>
        <tbody>${'<tr><td>+375 29 123-45-67</td><td>сегодня</td></tr>'.repeat(60)}</tbody>
      </table></div>`,
    ),
  },
  '/sticky-huge': {
    step: 'телефон',
    rule: 'закреплённое съело экран',
    html: page(
      'Права',
      `<div style="height:45vh;overflow:auto"><div style="position:sticky;top:0;height:38vh;background:#eef">Роли</div>
      ${'<p>Просмотр заказов</p>'.repeat(40)}</div>`,
    ),
  },
}

export const ACTED: Record<string, Acted> = { ...READS, ...WRITES, ...INPUTS, ...HINTS, ...POPUPS }

/** Writes that leave after the walk has given their button its half second: a sign-out that ends something else first. */
export const LATE_WRITES: Record<string, { html: string; script: () => unknown }> = {
  '/late-write': {
    html: page(
      'Профиль',
      '<button id="out" type="button">Выйти</button> <button type="button">Скопировать ссылку</button>',
    ),
    script: () =>
      kit.on('out', 'click', () =>
        setTimeout(() => void fetch('/api/sign-out', { method: 'POST' }).catch(() => {}), 1_500),
      ),
  },
  '/late-popup': {
    html: page('Накладная', '<button id="print" type="button">Распечатать</button>'),
    script: () => kit.on('print', 'click', () => open('/late-popup-sheet')),
  },
  '/late-popup-sheet': {
    html: page('Лист печати', '<p>Накладная № 7</p>'),
    script: () => setTimeout(() => void fetch('/api/sign-out', { method: 'POST' }).catch(() => {}), 1_500),
  },
}

/** Sixty rows with the same two icons, and a note of what the mouse has done to them. */
export const ICON_ROWS: Record<string, { html: string; script: () => unknown }> = {
  '/icon-rows': {
    html: page(
      'Заказы года',
      `<table><tbody>${Array.from(
        { length: 60 },
        (_, row) =>
          `<tr><td>Заказ</td><td><button aria-label="Изменить ${row + 1}">${ICON}</button></td><td><button aria-label="Удалить ${row + 1}">${ICON.replace('M2', 'M3')}</button></td></tr>`,
      ).join('')}</tbody></table>`,
    ),
    script: () => {
      const hovered: (string | null)[] = []
      const seen = { hovered, pressed: 0 }
      Object.assign(globalThis, seen)
      kit.hints()
      document.addEventListener('pointerover', ({ target }) => {
        const icon = (target as Element).closest('button')
        if (icon && hovered.at(-1) !== icon.ariaLabel) hovered.push(icon.ariaLabel)
      })
      document.addEventListener('pointerdown', () => Object.assign(globalThis, { pressed: (seen.pressed += 1) }))
    },
  },
}

/** Correct pages: all steps must be silent on them. */
export const ACTED_CORRECT: Record<string, { html: string; script?: () => unknown }> = {
  /* Icons of a row that say what they do, one the project wants silent, and icons with words. */
  '/ok-icons': {
    html: page(
      'Заказы недели',
      `<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center">
        <button aria-label="Изменить заказ">${ICON}</button><button aria-label="Открыть карту">${ICON}</button>
        <button aria-label="Красный" data-hint="">${ICON}</button><button>${ICON} Печать</button>
        <span>Письма</span><button role="switch" aria-checked="true" aria-label="Присылать письма" style="width:40px"></button>
      </div>`,
    ),
  },
  '/ok-list-address': {
    html: page('Заказы в работе', '<button id="open" aria-haspopup="menu">Действия</button><div id="place"></div>'),
    script: () => {
      kit.on('open', 'click', () => history.replaceState({}, '', '?view=actions'))
      kit.popover('<div role="menu" aria-labelledby="open"><button role="menuitem">Открыть</button></div>')
    },
  },
  '/ok-write-address': {
    html: page('Новый акт', FORM),
    script: () =>
      kit.form(async () => {
        await kit.save().catch(() => {
          history.replaceState({}, '', '?draft=1')
          kit.show('said', 'Не удалось сохранить')
        })
      }),
  },
  /* The dialog opens with a placeholder and gets what it shows a moment later. */
  '/ok-dialog-loads': {
    html: page('Договоры клиента', '<button id="open">Показать договоры</button><div id="place"></div>'),
    script: () => {
      kit.popover(
        '<div role="dialog" aria-label="Договоры"><ul aria-busy="true" style="width:200px;height:80px"></ul></div>',
      )
      kit.on('open', 'click', () =>
        setTimeout(
          () => kit.show('place', '<div role="dialog" aria-label="Договоры"><p>Договоров нет.</p></div>'),
          1_500,
        ),
      )
    },
  },
  '/ok-search-kept': {
    html: '<main></main>',
    script: () => kit.cardList({ isKept: true }),
  },
  /* The mark «read» of `/voice` goes by itself with what the person does, and its failure is nobody's news. */
  '/ok-background-write': {
    html: page(
      'Сообщения',
      '<input id="text" aria-label="Сообщение"><button id="send">Отправить</button><p id="place"></p>',
    ),
    script: () =>
      kit.on('send', 'click', () => {
        kit.show('place', 'Ответ команды: сделаем на неделе')
        void fetch('/api/voice/messages/read', { method: 'POST', body: '{}' }).catch(() => {})
      }),
  },
  /* The year and the calendar button are one field, as in Nuxt UI: it is left when the focus leaves both, not on Tab to the button. */
  '/ok-year-group': {
    html: page(
      'Дата договора',
      `<div id="date" style="display:flex;gap:8px"><div id="year" role="spinbutton" aria-label="Год" aria-valuenow="2026" tabindex="0" data-segment="year">2026</div>
        <button type="button" aria-label="Открыть календарь">${ICON}</button></div>`,
    ),
    script: () => {
      let [typed, saved] = ['', '2026']
      kit.on('year', 'keydown', ({ key }) => {
        if (!/\d/u.test(key)) return
        typed = typed.length === 4 ? key : typed + key
        if (typed.length === 4) saved = typed
        kit.show('year', typed)
      })
      kit.on('date', 'focusout', ({ relatedTarget }) => {
        if (relatedTarget instanceof Node && kit.$('date').contains(relatedTarget)) return
        typed = ''
        kit.show('year', saved)
      })
    },
  },
  /* A menu as tall as the visible part of the window allows, as Reka sizes its lists. */
  '/ok-list-sized': {
    html: page('Заказы склада', '<button id="open" aria-haspopup="menu">Выбор столбцов</button><div id="place"></div>'),
    script: () => {
      const item = '<div role="menuitem" tabindex="-1" style="height:32px">Столбец</div>'
      kit.on('open', 'click', () => {
        const height = visualViewport!.height - 64
        const menu = `<div role="menu" aria-label="Столбцы" style="position:fixed;top:56px;left:16px;width:200px;max-height:${height}px;overflow:auto;background:#fff">${item.repeat(30)}</div>`
        kit.show('place', kit.$('place').innerHTML ? '' : menu)
      })
      document.addEventListener('keydown', ({ key }) => {
        if (key === 'Escape') kit.show('place', '')
      })
    },
  },
  /* Text hidden on purpose: a place kept for a time that is not there yet. */
  '/ok-transparent-text': {
    html: page('Смена', '<p style="color:transparent">00:00 до конца смены</p><p>Смена идёт</p>'),
  },
  /* The list of a Nuxt UI select: what is taken out of the flow is neither the list nor its parent, but the box around both. */
  '/ok-select-list': {
    html: page(
      'Новый договор склада',
      `${opener('Календарные дни')}<p><button style="width:260px">Открыть карту</button></p>`,
    ),
    script: () =>
      kit.popover(`<div style="position:absolute;z-index:50;width:280px"><div><div>
        <div role="listbox" aria-label="Тип дней" style="position:relative;background:#fff;border:1px solid #999;height:110px">
          <div role="option" aria-selected="true">Календарные дни</div><div role="option" aria-selected="false">Рабочие дни</div>
        </div>
      </div></div></div>`),
  },
  '/ok-lists': {
    html: page(
      'Список клиентов',
      '<ul id="list">Загрузка…</ul><h2>Последние заявки</h2><ul id="orders">Загрузка…</ul>',
    ),
    script: () => {
      kit.live('list', '/api/clients')
      kit.live('orders', '/api/orders')
      /* A neighbour window of the same person changes the profile, and this one reads its session again. */
      void fetch('/api/auth/get-session')
      void fetch('/api/auth/get-session')
    },
  },
  /* The error screen of the application says enough by itself, and the page comes back with the network. */
  '/ok-error-screen': {
    html: page('Отчёт за квартал', LIST),
    script: () => {
      const load = async () => {
        if (document.querySelector('#list') === null) {
          location.reload()
          return
        }
        try {
          kit.show('list', kit.items(await kit.read('/api/report')))
        } catch {
          kit.crash('the report is not available')
        }
      }
      kit.onReturn(load)
      return load()
    },
  },
  /* One list waits for the network, which really was lost, the other for a return to the tab,
     and listens for it on the window: that is what the query client does. */
  '/ok-heal': {
    html: page('Дежурные', '<ul id="list">Загрузка…</ul><h2>В отпуске</h2><ul id="orders">Загрузка…</ul>'),
    script: () => {
      const keep = (id: string, url: string) => {
        let isRead = false
        const load = async () => {
          if (isRead) return
          try {
            kit.show(id, kit.items(await kit.read(url)))
            isRead = true
          } catch {
            kit.show(id, '<li role="alert">Не удалось загрузить</li>')
          }
        }
        void load()
        return load
      }
      const [reread, look] = [keep('list', '/api/duty'), keep('orders', '/api/vacations')]
      let wasLost = false
      addEventListener('offline', () => (wasLost = true))
      addEventListener('online', () => {
        if (wasLost) void reread()
      })
      addEventListener('visibilitychange', () => void look())
    },
  },
  '/ok-create': {
    html: page('Создать склад', `<p>Заполните название и адрес склада.</p>${FORM}`),
    script: () => {
      kit.form(() => kit.save().catch(() => kit.show('said', 'Не удалось сохранить, повторите')))
      /* A counter that a person is not expecting here. */
      return kit.get('/api/unread').catch(() => {})
    },
  },
  '/ok-stale': {
    html: page('Остаток на счёте', '<p id="said" role="status"></p><div id="list"></div>'),
    script: () => {
      const load = async () => {
        try {
          kit.show('list', kit.items(await kit.read('/api/stores')))
          kit.show('said', '')
        } catch {
          kit.show('said', kit.$('list').textContent ? 'Данные не обновляются с 12:40' : 'Не удалось загрузить')
        }
      }
      kit.onReturn(load)
      return load()
    },
  },
  '/ok-form': {
    html: page(
      'Карточка клиента',
      `${FORM}<button id="open" type="button">Добавить контакт</button><div id="place"></div>`,
    ),
    script: () => {
      kit.form(() => kit.save().catch(() => kit.show('said', 'Не удалось сохранить, попробуйте ещё раз')))
      kit.popover(`<div role="dialog" aria-label="Новый контакт">
        <label>Телефон <input type="tel"></label><button id="create">Создать</button><p id="refusal" role="alert"></p>
      </div>`)
      let isBusy = false
      kit.on('place', 'click', async ({ target }) => {
        if (target !== kit.$('create') || isBusy) return
        isBusy = true
        await kit.save().then(
          () => kit.show('place', ''),
          () => kit.show('refusal', 'Не удалось создать контакт'),
        )
        isBusy = false
      })
    },
  },
  '/ok-leave': {
    html: page('Новый заказ', FORM),
    script: () =>
      kit.form(async () => {
        try {
          await kit.save()
          location.href = '/ok-lists'
        } catch {
          kit.show('said', 'Не удалось сохранить, попробуйте ещё раз')
        }
      }),
  },
  '/ok-spin': {
    html: page('Новая заявка', FORM),
    script: () =>
      kit.form(async () => {
        kit.show('send', 'Сохранить <i class="animate-spin"></i>')
        await kit.save().catch(() => kit.show('said', 'Не удалось сохранить, попробуйте ещё раз'))
        kit.show('send', 'Сохранить')
      }),
  },
  /* The loading screen of a project: its words are brought by CSS. */
  '/ok-slow-words': {
    html: SLOW_WORDS('5s', '15s'),
    script: () => kit.instead('/api/report'),
  },
  '/ok-retry': {
    html: page('Сводка дня', LIST),
    script: () => {
      let pause = 5_000
      let isRead = false
      const load = async () => {
        try {
          kit.show('list', kit.items(await kit.read('/api/day')))
          isRead = true
        } catch {
          kit.show('list', '<li role="alert">Не удалось загрузить, пробуем ещё раз</li>')
          kit.after((pause *= 2), load)
        }
      }
      addEventListener('online', () => {
        if (!isRead) void load()
      })
      return load()
    },
  },
  '/ok-search': {
    html: page('Клиенты завода', SEARCH),
    script: () => {
      const search = kit.$('search')
      let isRead = false
      const load = async () => {
        try {
          kit.show('rows', kit.rows(await kit.read(`/api/table?q=${encodeURIComponent(search.value)}`)))
          isRead = true
        } catch {
          isRead = false
          kit.show('rows', '<tr><td role="alert">Не удалось загрузить</td></tr>')
        }
      }
      search.value = new URLSearchParams(location.search).get('q') ?? ''
      kit.on('search', 'input', () => {
        history.replaceState({}, '', search.value ? `?q=${encodeURIComponent(search.value)}` : location.pathname)
        void load()
      })
      addEventListener('online', () => {
        if (!isRead) void load()
      })
      return load()
    },
  },
  '/ok-year': {
    html: page(
      'Дата доставки',
      '<div id="year" role="spinbutton" aria-label="Год" aria-valuenow="2026" tabindex="0" data-segment="year">2026</div>',
    ),
    script: () => {
      let typed = ''
      kit.on('year', 'click', () => (typed = ''))
      kit.on('year', 'keydown', ({ key }) => {
        if (/\d/u.test(key) && typed.length < 4) typed += key
        kit.show('year', typed)
      })
    },
  },
  '/ok-year-saved': {
    html: page(
      'Дата счёта',
      '<div id="year" role="spinbutton" aria-label="Год" aria-valuenow="2026" tabindex="0" data-segment="year">2026</div>',
    ),
    script: () => {
      let [typed, saved] = ['', '2026']
      kit.on('year', 'keydown', ({ key }) => {
        if (!/\d/u.test(key)) return
        typed = typed.length === 4 ? key : typed + key
        if (typed.length === 4) saved = typed
        kit.show('year', typed)
      })
      /* Left with the year not fully typed: the last complete date is back in place. */
      kit.on('year', 'blur', () => {
        typed = ''
        kit.show('year', saved)
      })
    },
  },
  '/ok-number': {
    html: page(
      'Сумма и срок',
      `<label>Сумма <input id="sum" inputmode="decimal" value="0"></label> <label>Дней <input id="days" inputmode="numeric" value="7"></label>
      <label>Итого <input inputmode="decimal" value="0" readonly></label> <label>Договор <input value="N-7000" readonly></label>
      <label>Индекс <input maxlength="6"></label> <label>Код <input inputmode="numeric" autocomplete="one-time-code" maxlength="1"></label>
      <p id="said" role="alert"></p>`,
    ),
    script: () => {
      kit.on('sum', 'blur', () => {
        kit.$('sum').value = kit.$('sum').value.replace('.', ',')
      })
      kit.on('days', 'input', () => {
        const isWrong = !/^\d*$/u.test(kit.$('days').value)
        kit.$('days').setAttribute('aria-invalid', String(isWrong))
        kit.show('said', isWrong ? 'Введите целое число дней' : '')
      })
    },
  },
  /* A field that saves itself: you can type in it, but the write must not reach the server. */
  '/ok-autosave': {
    html: page(
      'Настройки склада',
      `<div role="tablist"><button role="tab" aria-selected="true">Адрес</button><button id="stock" role="tab" aria-selected="false">Остатки</button></div>
      <div id="panel">Минск</div><p id="said" role="alert"></p>`,
    ),
    script: () => {
      kit.on('stock', 'click', () => kit.show('panel', '<label>Порог <input inputmode="decimal" value="7"></label>'))
      kit.on('panel', 'change', () =>
        kit.save().then(
          () => kit.show('said', ''),
          () => kit.show('said', 'Не удалось сохранить, попробуйте ещё раз'),
        ),
      )
    },
  },
  '/ok-popover': {
    html: page('Заказы года', opener('Добавить фильтр')),
    script: () =>
      kit.popover(
        '<div role="dialog" aria-labelledby="open" style="position:absolute;width:240px;padding:8px;background:#fff"><label>Поле <input type="text"></label></div>',
      ),
  },
  /* A phone lifts these fields above the keys by itself, and a pretended keyboard cannot. */
  '/ok-low-field': {
    html: '<main style="padding-top:60vh"><h1>Отзыв о доставке</h1><label>Текст <input></label></main>',
  },
  '/ok-fixed-field': {
    html: `<main style="height:150vh"><h1>Лента заказа</h1><p>Заказ принят.</p></main>
    <div style="position:fixed;bottom:8px;left:8px"><label>Заметка <input></label></div>`,
  },
  '/ok-keyboard': {
    html: `<div id="shell" style="position:fixed;top:0;left:0;right:0;height:100vh;display:flex;flex-direction:column">
      <header style="height:56px">Переписка с клиентом</header>
      <div style="flex:1;overflow:auto"><p>Здравствуйте, когда будет доставка?</p></div>
      <input aria-label="Сообщение" style="margin:8px">
    </div>`,
    script: () =>
      visualViewport!.addEventListener('resize', () =>
        setTimeout(() => {
          kit.$('shell').style.height = `${visualViewport!.height}px`
        }, 400),
      ),
  },
  '/ok-toast': {
    html: `<main style="height:90vh"><h1>Переписка</h1><p>Здравствуйте, доставка завтра.</p></main>${BOTTOM_BUTTON}<div id="toast"></div>`,
    script: () =>
      kit.every(60_000, async () => {
        if ((await kit.buildId()) === 'own') return
        kit.$('toast').style.cssText = 'position:fixed;top:120px;right:16px;padding:16px;background:#eee'
        kit.show('toast', 'Вышла новая версия, обновите страницу')
      }),
  },
}
