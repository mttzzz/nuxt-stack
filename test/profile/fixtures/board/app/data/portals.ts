/* Six invented portals as data: what each knows of a person. Every write changes this state, so the board shows the new value. */
import type {
  ChipsRow,
  ChoiceRow,
  ListItem,
  ListRow,
  ProfileAccount,
  ProfilePerson,
  ProfileRow,
  ProfileSection,
  SwitchRow,
  TelegramRow,
  TextRow,
} from '@mttzzz/nuxt-stack/profile/types'
import { reactive } from 'vue'

import { write } from './control'

export interface Portal {
  key: string
  title: string
  primary: string
  hasSidebar: boolean
  menu: { label: string; icon: string }[]
  chat: boolean
  person: ProfilePerson
  sections: ProfileSection[]
  accounts?: ProfileAccount[]
  /** What the section `plan` says for the account of a company. */
  company?: ProfileSection
}

const PC = 'i-lucide-monitor'
const PHONE = 'i-lucide-smartphone'
export const LONG_NAME = 'Анастасия Витольдовна Рождественская'
export const LONG_PLACE = 'Приморск, проспект Садовый 125 (ТЦ «Мир», 3 этаж)'
export const LONG_EMAIL = 'anastasia.rozhdestvenskaya.sales.north@example.com'

export function portalOf(query: URLSearchParams): Portal {
  const key = query.get('portal') ?? 'money'
  let state: Portal
  const rows = (): ProfileRow[] => [
    ...state.sections.flatMap((section) => section.rows),
    ...(state.company?.rows ?? []),
    ...((state.person.facts ?? []) as ProfileRow[]),
  ]
  const find = <Row extends ProfileRow>(id: string): Row => rows().find((row) => row.id === id) as Row

  const text = (id: string, label: string, value: string, more: Partial<TextRow> = {}): TextRow => ({
    id,
    kind: 'text',
    label,
    value,
    save: write(id, (next: string) => (find<TextRow>(id).value = next)),
    ...more,
  })
  const locked = (id: string, label: string, value: string, why: string): TextRow => ({
    id,
    kind: 'text',
    label,
    value,
    locked: why,
  })
  const flip = (id: string, label: string, on: boolean, more: Partial<SwitchRow> = {}): SwitchRow => ({
    id,
    kind: 'switch',
    label,
    on,
    save: write(id, (next: boolean) => (find<SwitchRow>(id).on = next)),
    ...more,
  })
  const choice = (id: string, label: string, value: string, options: ChoiceRow['options']): ChoiceRow => ({
    id,
    kind: 'choice',
    label,
    value,
    options,
    save: write(id, (next: string) => (find<ChoiceRow>(id).value = next)),
  })
  const telegram = (more: Partial<TelegramRow>): TelegramRow => ({
    id: 'telegram',
    kind: 'telegram',
    label: 'Telegram',
    state: 'on',
    bot: 'example_bot',
    invite: async () => ({ url: 'https://t.me/example_bot?start=invite', expiresAt: '2027-01-01T00:00:00Z' }),
    refresh: write('telegram-refresh', () => (find<TelegramRow>('telegram').state = 'on')),
    check: async () => ({ text: 'Дошло', isOk: true }),
    disconnect: write('telegram-disconnect', () => (find<TelegramRow>('telegram').state = 'off')),
    ...more,
  })
  const list = (
    id: string,
    label: string,
    nouns: ListRow['nouns'],
    items: [string, string, string, boolean?][],
    more: Partial<ListRow> = {},
  ): ListRow => ({
    id,
    kind: 'list',
    label,
    nouns,
    end: 'Выйти',
    items: items.map(([name, detail, icon, isThis], at): ListItem => ({
      id: `${id}-${at}`,
      label: name,
      detail,
      icon,
      isThis,
      badge: isThis ? 'это устройство' : undefined,
      end: isThis
        ? undefined
        : write(`${id}-end`, () => {
            const row = find<ListRow>(id)
            row.items = row.items.filter((item) => item.id !== `${id}-${at}`)
          }),
    })),
    ...more,
  })
  const online = (row: ListRow): ListRow => ({
    ...row,
    items: row.items.map((item, at) => (at === 0 ? { ...item, badge: 'в сети' } : item)),
  })
  const devices = (...items: [string, string, string, boolean?][]): ProfileSection => ({
    id: 'devices',
    title: 'Где вы вошли',
    icon: 'i-lucide-monitor-smartphone',
    onOpen: write('opened-devices'),
    rows: [list('devices', 'Устройства', ['устройство', 'устройства', 'устройств'], items)],
  })
  const link = (
    id: string,
    label: string,
    to: string,
    more: { value?: string; icon?: string; count?: number } = {},
  ) => ({
    id,
    kind: 'link' as const,
    label,
    to,
    ...more,
  })
  const chips = (id: string, label: string, names: string[]): ChipsRow => ({
    id,
    kind: 'chips',
    label,
    items: names.map((name, at) => ({
      id: `${id}-${at}`,
      label: name,
      remove: write(`${id}-remove`, () => {
        const row = find<ChipsRow>(id)
        row.items = row.items.filter((item) => item.id !== `${id}-${at}`)
      }),
    })),
  })

  const person = (more: ProfilePerson): ProfilePerson => ({
    hasPhotoEdit: true,
    onPhoto: (image) => (state.person.image = image),
    ...more,
  })
  const naming = (...fields: [string, string, string][]): ProfilePerson['naming'] => ({
    fields: fields.map(([id, label, value]) => ({ id, label, value, max: 60 })),
    hint: 'Видно в таблицах и уведомлениях',
    save: write('naming', (values: Readonly<Record<string, string>>) => {
      const name = state.person.naming!
      state.person.naming = { ...name, fields: name.fields.map((field) => ({ ...field, value: values[field.id]! })) }
      state.person.name = Object.values(values).join(' ')
    }),
  })
  const email = (value: string): TextRow => ({
    id: 'email',
    kind: 'text',
    label: 'Почта',
    value,
    hint: 'На неё приходит код для входа',
    confirm: {
      send: write('email-send'),
      check: write('email-check', (next: string) => {
        find<TextRow>('email').value = next
        state.person.email = next
      }),
    },
  })

  const money = (): Portal => ({
    key,
    title: 'Помощник',
    primary: 'orange',
    hasSidebar: true,
    menu: [
      { label: 'Чат', icon: 'i-lucide-message-square-plus' },
      { label: 'Картинки', icon: 'i-lucide-image' },
      { label: 'Компания', icon: 'i-lucide-building-2' },
    ],
    chat: true,
    person: person({
      name: 'Анна Ковалёва',
      email: 'anna.kovaleva@example.com',
      image: '/face.svg',
      words: ['Администратор компании'],
      naming: naming(['name', 'Имя', 'Анна Ковалёва']),
      facts: [email('anna.kovaleva@example.com')],
    }),
    accounts: [
      { id: 'own', label: 'Личный аккаунт', hint: '37,42 BYN · до 19 января' },
      { id: 'company', label: 'ООО «Пример»', hint: '1 204,60 BYN · платит компания' },
    ],
    company: {
      id: 'plan',
      title: 'Подписка',
      icon: 'i-lucide-credit-card',
      ofAccount: true,
      summary: {
        value: '1 204,60',
        unit: 'BYN',
        caption: 'Платит компания, хватит примерно до марта',
        progress: { part: 0.71, label: 'Активна до 1 марта' },
        bars: { values: [31, 28, 40, 22, 9, 6, 35, 44, 38, 41, 12, 8, 47, 39], label: 'Последние 14 дней' },
      },
      rows: [locked('balance', 'Баланс', '1 204,60 BYN', 'Обновляется сам')],
    },
    sections: [
      {
        id: 'plan',
        title: 'Подписка',
        icon: 'i-lucide-credit-card',
        ofAccount: true,
        summary: {
          value: '37,42',
          unit: 'BYN',
          caption: 'Хватит примерно на 18 дней',
          progress: { part: 0.74, label: 'Активна до 19 января' },
          bars: { values: [2, 1, 3, 2, 0, 0, 4, 2, 5, 3, 1, 0, 3, 2], label: 'Последние 14 дней' },
        },
        rows: [
          locked('subscription', 'Подписка', 'Активна до 19 января 2027', 'Продлится, когда вы оплатите'),
          locked('balance', 'Баланс', '37,42 BYN', 'Обновляется сам'),
          { id: 'plans', kind: 'own', label: 'Пополнить баланс' },
          link('transactions', 'Операции', '/operations', { value: '214 за декабрь', icon: 'i-lucide-receipt' }),
          link('stats', 'Расходы', '/stats', { value: '61,18 BYN за месяц', icon: 'i-lucide-chart-column' }),
        ],
      },
      {
        id: 'notify',
        title: 'Уведомления',
        icon: 'i-lucide-bell',
        hint: 'Код для входа приходит на почту всегда',
        rows: [
          telegram({ account: '@anna_k', last: 'Последнее сообщение дошло вчера в 18:40' }),
          flip('batch', 'Партия картинок готова', true, { quick: true }),
          flip('answer', 'Долгий ответ готов', true),
          flip('expire', 'Подписка заканчивается', true, { hint: 'За три дня, в Telegram и на почту' }),
          link('journal', 'Что мы вам присылали', '/notices', { value: '12 за месяц', icon: 'i-lucide-history' }),
        ],
      },
      {
        id: 'memory',
        title: 'Память помощника',
        icon: 'i-lucide-brain',
        hint: 'Что помощник помнит о вас во всех разговорах',
        summary: {
          value: '2 записи',
          quote: 'Работаю в косметической компании, пишу тексты для карточек товара. Ответы короткие, без вступлений.',
        },
        rows: [{ id: 'memory', kind: 'own', label: 'Память' }],
      },
      {
        id: 'browsers',
        title: 'Браузеры',
        icon: 'i-lucide-globe',
        rows: [
          choice('place', 'Где открывать сайты', 'mine', [
            { value: 'mine', label: 'В моём браузере', hint: 'Под вашими логинами' },
            { value: 'cloud', label: 'В облачном', hint: 'Без ваших логинов' },
            { value: 'ask', label: 'Спрашивать' },
          ]),
          online(
            list(
              'browsers',
              'Подключённые браузеры',
              ['браузер', 'браузера', 'браузеров'],
              [
                ['Рабочий компьютер', 'Edge на Windows · в сети', 'i-lucide-globe'],
                ['Ноутбук', 'Chrome на macOS · был вчера', 'i-lucide-globe'],
              ],
              { end: 'Отключить', add: { label: 'Подключить этот браузер', run: () => {} } },
            ),
          ),
        ],
      },
      devices(
        ['Edge на Windows', 'Сейчас', PC, true],
        ['Safari на iPhone', 'Сегодня в 09:14', PHONE],
        ['Chrome на macOS', 'Вчера в 21:02', PC],
      ),
    ],
  })

  const shipping = (): Portal => ({
    key,
    title: 'Отгрузки',
    primary: 'sky',
    hasSidebar: true,
    menu: [
      { label: 'Отгрузки', icon: 'i-lucide-truck' },
      { label: 'Неделя', icon: 'i-lucide-calendar-days' },
      { label: 'Контакты', icon: 'i-lucide-contact' },
    ],
    chat: true,
    person: person({
      name: 'Петрова Дарья',
      email: 'daria.petrova@example.com',
      image: '/face.svg',
      words: ['Записывает отгрузки', 'Партнёр «Пример»'],
      naming: naming(['last', 'Фамилия', 'Петрова'], ['first', 'Имя', 'Дарья']),
      facts: [
        text('phone', 'Телефон', '+375 (29) 000-00-00', {
          type: 'tel',
          empty: 'Не указан',
          hint: 'По нему звонит склад',
        }),
        locked('email', 'Почта', 'daria.petrova@example.com', 'Её меняет администратор'),
      ],
    }),
    sections: [
      {
        id: 'notify',
        title: 'Сообщения',
        icon: 'i-lucide-bell',
        hint: 'Об отгрузках и ответах на ваши сообщения. Без Telegram пишем на почту',
        rows: [telegram({ state: 'off' })],
      },
      {
        id: 'security',
        title: 'Вход',
        icon: 'i-lucide-key-round',
        rows: [
          {
            id: 'password',
            kind: 'password',
            label: 'Пароль',
            value: 'Один на новый и старый сайт',
            save: write('password'),
          },
        ],
      },
      devices(
        ['Edge на Windows', 'Сейчас', PC, true],
        ['Safari на iPhone', 'Сегодня в 08:12', PHONE],
        ['Браузер на Windows', '24 декабря', PC],
      ),
      {
        id: 'remembered',
        title: 'Что портал запомнил',
        icon: 'i-lucide-bookmark',
        rows: [
          chips('hidden', 'Скрыто в календаре', ['Замеры', 'Рекламации']),
          chips('pinned', 'Закреплённые салоны', ['Садовая 35']),
        ],
      },
    ],
  })

  const offers = (): Portal => ({
    key,
    title: 'Предложения',
    primary: 'blue',
    hasSidebar: true,
    menu: [
      { label: 'Клиенты', icon: 'i-lucide-users' },
      { label: 'Сделки', icon: 'i-lucide-file-text' },
    ],
    chat: true,
    person: person({
      name: 'Игорь Орлов',
      email: 'igor.orlov@example.com',
      words: ['Дизайнер'],
      naming: naming(['name', 'Имя', 'Игорь Орлов']),
      facts: [
        locked('partner', 'Партнёр', 'Пример', 'Назначает администратор'),
        choice('salon', 'Салон', 'centre', [
          { value: 'centre', label: 'Приморск, проспект Садовый 65 (ТЦ «Мир»)' },
          { value: 'park', label: 'Приморск, улица Парковая 11' },
          { value: 'none', label: 'Без салона', hint: 'Клиенты салона станут вам недоступны' },
        ]),
        link('partners', 'Под вашим управлением', '/partners/1', { value: 'Пример', icon: 'i-lucide-briefcase' }),
        locked('email', 'Почта', 'igor.orlov@example.com', 'На неё приходит код для входа. Изменить её нельзя'),
      ],
    }),
    sections: [
      {
        id: 'buyer',
        title: 'Видит покупатель',
        icon: 'i-lucide-eye',
        hint: 'Это стоит на карточке вашего предложения. Правка меняет её у всех ваших клиентов',
        rows: [
          { id: 'card', kind: 'own', label: 'Так вас видит покупатель', isPicture: true },
          text('phone', 'Телефон', '', { type: 'tel', empty: 'Не указан', needed: 'Покупателю некуда позвонить' }),
          text('bio', 'О себе', 'Дизайнер кухонь, выезжаю на замер по городу и области', {
            type: 'multiline',
            empty: 'Пусто',
          }),
        ],
      },
      {
        id: 'files',
        title: 'Предложения',
        icon: 'i-lucide-file-text',
        rows: [
          flip('rename', 'Переименовывать файлы клиентов', true, {
            quick: true,
            hint: 'Имя клиента и дата вместо «IMG_0214»',
          }),
        ],
      },
      devices(['Chrome на Windows', 'Сейчас', PC, true], ['Chrome на Windows', '4 входа, последний вчера', PC]),
    ],
  })

  const certs = (): Portal => ({
    key,
    title: 'Сертификаты',
    primary: 'indigo',
    hasSidebar: true,
    menu: [
      { label: 'Главная', icon: 'i-lucide-house' },
      { label: 'Разговоры', icon: 'i-lucide-messages-square' },
      { label: 'Проекты', icon: 'i-lucide-folder-kanban' },
    ],
    chat: true,
    person: person({
      name: 'Елена Кузнецова',
      email: 'elena.kuznetsova@example.com',
      image: '/face.svg',
      words: ['Руководитель отдела'],
      naming: naming(['name', 'Имя', 'Елена Кузнецова']),
      facts: [
        text('phone', 'Телефон', '+375 33 000-00-00', { type: 'tel', empty: 'Не указан' }),
        text('birthday', 'День рождения', '14 марта', { empty: 'Не указан' }),
        locked('email', 'Почта', 'elena.kuznetsova@example.com', 'Её меняет администратор'),
      ],
    }),
    sections: [
      {
        id: 'notify',
        title: 'Уведомления',
        icon: 'i-lucide-bell',
        rows: [
          telegram({ state: 'blocked', account: '@elena_c', last: 'С 21 декабря сообщения не доходят' }),
          choice('chats', 'Сообщения из разговоров', 'important', [
            { value: 'all', label: 'Все', hint: 'Каждое сообщение в ваших разговорах' },
            { value: 'important', label: 'Только важные', hint: 'Когда вас упомянули или ответили вам' },
            { value: 'none', label: 'Не присылать' },
          ]),
          flip('reactions', 'Реакции на мои сообщения', false),
          flip('payments', 'Входящие платежи', true, {
            locked: 'Приходят всем бухгалтерам и менеджеру сделки',
          }),
          flip('blink', 'Мигать значком вкладки', true, { hint: 'Когда есть непрочитанное' }),
        ],
      },
      {
        id: 'look',
        title: 'Вид',
        icon: 'i-lucide-sparkles',
        rows: [flip('mascot', 'Маскот', true, { quick: true, hint: 'Выглядывает из-за края экрана' })],
      },
      {
        id: 'programs',
        title: 'Подключённые программы',
        icon: 'i-lucide-plug',
        hint: 'Видят данные портала от вашего имени',
        rows: [
          list(
            'programs',
            'Программы',
            ['программа', 'программы', 'программ'],
            [['Помощник', 'С 3 декабря · обращался сегодня в 12:06', 'i-lucide-bot']],
            {
              end: 'Отключить',
              empty: 'Пока ничего не подключено',
              add: { label: 'Подключить программу', run: () => {} },
            },
          ),
        ],
      },
      devices(['Chrome на Windows', 'Сейчас', PC, true], ['Safari на iPhone', 'Вчера в 19:30', PHONE]),
    ],
  })

  const report = (): Portal => ({
    key,
    title: 'Отчёт',
    primary: 'emerald',
    hasSidebar: false,
    menu: [],
    chat: true,
    person: person({
      name: 'Дмитрий Сидоров',
      email: 'dmitry.sidorov@example.com',
      words: ['Доступ к отчёту'],
      nameLocked: 'Имя берём из справочника',
      facts: [
        locked('email', 'Почта', 'dmitry.sidorov@example.com', 'По ней вы входите, меняет администратор'),
        link('access', 'Кому открыт отчёт', '/access', { value: '14 человек', icon: 'i-lucide-users' }),
      ],
    }),
    sections: [devices(['Chrome на Windows', 'Сейчас', PC, true])],
  })

  const gate = (): Portal => ({
    key,
    title: 'Шлюз',
    primary: 'violet',
    hasSidebar: true,
    menu: [
      { label: 'Сводка', icon: 'i-lucide-layout-dashboard' },
      { label: 'Поставщики', icon: 'i-lucide-send' },
    ],
    chat: false,
    person: person({
      name: 'Кирилл',
      email: 'kirill@example.com',
      naming: naming(['name', 'Имя', 'Кирилл']),
      facts: [locked('email', 'Почта', 'kirill@example.com', 'Адрес задаёт сервер')],
    }),
    sections: [devices(['Chrome на Windows', 'Сейчас', PC, true])],
  })

  /* The richest and the longest of all: thirteen sections, a name, a place and an address as long as they come. */
  const stress = (): Portal => {
    const portal = money()
    portal.person = person({
      ...portal.person,
      name: LONG_NAME,
      email: LONG_EMAIL,
      words: ['Руководитель направления по работе с партнёрами', LONG_PLACE],
      naming: naming(['name', 'Имя', LONG_NAME]),
      facts: [email(LONG_EMAIL), choice('salon', 'Салон', 'long', [{ value: 'long', label: LONG_PLACE }])],
    })
    portal.accounts![1]!.label = 'ООО «Очень длинное название компании-плательщика»'
    const extra = [
      'Отпуск и замены',
      'Доставка и самовывоз со складов',
      'Подписи в письмах',
      'Документы',
      'Горячие клавиши',
      'Язык',
      'Календарь и напоминания о встречах',
      'Выгрузки',
    ]
    portal.sections.push(
      ...extra.map((title, at): ProfileSection => ({
        id: `extra-${at}`,
        title,
        icon: 'i-lucide-box',
        rows:
          at % 2 === 0
            ? [
                flip(`extra-switch-${at}`, 'Присылать напоминания о делах на неделю вперёд', at % 4 === 0, {
                  quick: true,
                }),
              ]
            : [text(`extra-text-${at}`, 'Подпись', `${LONG_PLACE}, ${LONG_EMAIL}`)],
      })),
    )
    return portal
  }

  /* One section of two accounts with rows of the same ids, each written by a name of its own. */
  const firms = (): Portal => {
    const orders = (owner: string): ProfileSection => ({
      id: 'orders',
      title: 'Заказы',
      icon: 'i-lucide-package',
      ofAccount: true,
      rows: [
        {
          id: 'contact',
          kind: 'text',
          label: 'Телефон для курьера',
          value: '',
          empty: 'Не указан',
          needed: 'Без него курьер не позвонит',
          max: 20,
          save: write(`${owner}-contact`),
        },
        { id: 'sms', kind: 'switch', label: 'Сообщать о доставке', on: true, quick: true, save: write(`${owner}-sms`) },
      ],
    })
    return {
      key,
      title: 'Фирмы',
      primary: 'blue',
      hasSidebar: true,
      menu: [],
      chat: false,
      person: person({ name: 'Анна Ковалёва', email: 'anna@example.com' }),
      accounts: [
        { id: 'own', label: 'Личный' },
        { id: 'company', label: 'Фирма' },
      ],
      sections: [orders('own')],
      company: orders('company'),
    }
  }

  /* Two tiles under the head and a long conversation beside them. */
  const crew = (): Portal => {
    const portal = shipping()
    portal.person = person({
      name: 'Петров Кирилл',
      email: 'kirill.petrov@example.com',
      image: '/face.svg',
      words: ['Администратор'],
      naming: naming(['last', 'Фамилия', 'Петров'], ['first', 'Имя', 'Кирилл']),
      facts: [
        text('phone', 'Телефон', '+375 29 000-00-00', { type: 'tel' }),
        link('login', 'Почта для входа', '/access', { value: 'kirill.petrov@example.com' }),
      ],
    })
    portal.sections = [
      {
        id: 'notify',
        title: 'Уведомления',
        icon: 'i-lucide-bell',
        rows: [telegram({ account: '@kirill_p', last: 'Последнее сообщение дошло сегодня' })],
      },
      {
        ...devices(['Edge на Windows', 'Сейчас', PC, true], ['Edge на Windows', 'Вчера в 18:10', PC]),
        title: 'Вход и устройства',
      },
    ]
    return portal
  }

  /* The first screen of a new person: nothing connected, one device, nothing remembered. */
  const fresh = (): Portal => {
    const portal = crew()
    portal.sections = [
      {
        id: 'notify',
        title: 'Уведомления',
        icon: 'i-lucide-bell',
        hint: 'Об отгрузках и ответах на ваши сообщения. Без Telegram пишем на почту',
        rows: [telegram({ state: 'off' })],
      },
      { ...devices(['Edge на Windows', 'Сейчас', PC, true]), title: 'Вход и устройства' },
    ]
    return portal
  }

  const makers: Record<string, () => Portal> = {
    fresh,
    crew,
    money,
    shipping,
    offers,
    certs,
    report,
    gate,
    stress,
    firms,
  }
  state = reactive((makers[key] ?? money)())
  later(state, query)
  /* For the test: what a portal's own reads would change. */
  Object.assign(globalThis, { portal: state })
  return state
}

/* `?loading=plan,devices&ms=600`: those sections come later. `?broken=notify`: its data did not come until «Повторить»;
   with `&again=600` the first «Повторить» is as a read of vue-query in an outage: it forgets the failure, takes its time and fails anew; `&itself`: it is tried anew by itself. */
function later(state: Portal, query: URLSearchParams): void {
  const sections = (name: string) =>
    (query.get(name)?.split(',') ?? []).flatMap((id) => state.sections.filter((section) => section.id === id))
  for (const section of sections('loading')) {
    const { summary, rows } = section
    Object.assign(section, { isLoading: true, summary: undefined, rows: [] })
    setTimeout(() => Object.assign(section, { isLoading: false, summary, rows }), Number(query.get('ms') ?? 600))
  }
  for (const section of sections('broken')) {
    const { summary, rows } = section
    const again = Number(query.get('again') ?? 0)
    let left = again ? 2 : 1
    const failure = {
      text: 'Не получилось прочитать настройки',
      async retry() {
        left -= 1
        if (again) {
          Object.assign(section, { failure: undefined, isLoading: true })
          await new Promise((resolve) => setTimeout(resolve, again))
        }
        Object.assign(section, { isLoading: false }, left > 0 ? { failure } : { failure: undefined, summary, rows })
      },
    }
    Object.assign(section, { summary: undefined, rows: [], failure })
    /* As the strip does: nobody has pressed anything. */
    if (query.has('itself')) setTimeout(() => void failure.retry(), 1500)
  }
}
