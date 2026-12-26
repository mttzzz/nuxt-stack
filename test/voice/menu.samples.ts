/* The answers of `/api/voice` for the menu part, typed by what goes over the wire. */
import type { NewsCard, SendBody, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'

export const NEWS: NewsCard[] = [
  {
    version: '2026.12.26-2',
    date: '2026-12-26',
    title: 'Отбор по статусу в заявках',
    line: 'Нажмите на статус над таблицей: останутся только такие заявки.',
    to: '/orders',
    try: 'Попробовать в заявках',
  },
  {
    version: '2026.12.26-1',
    date: '2026-12-26',
    title: 'Счета скачиваются одним файлом',
    line: 'Отметьте несколько строк и скачайте всё разом, одним PDF.',
    to: '/documents',
    try: 'Открыть документы',
  },
  /* The menu of this person has no warehouse: not shown, not counted. */
  {
    version: '2026.12.25-1',
    date: '2026-12-25',
    title: 'Инвентаризация склада с телефона',
    line: 'Сканируйте полки камерой, расхождения посчитаются сами.',
    to: '/warehouse',
    try: 'Открыть склад',
  },
  {
    version: '2026.12.24-3',
    date: '2026-12-24',
    title: 'Транзакции стали понятнее',
    line: 'Видно, кто платил, за что и когда пришли деньги.',
  },
  {
    version: '2026.12.20-1',
    date: '2026-12-20',
    title: 'Тёмная тема',
    line: 'Переключается кнопкой рядом с названием портала.',
    to: '/',
    try: 'Посмотреть',
  },
]

export const summaryOf = (own: Partial<VoiceSummary> = {}): VoiceSummary => ({
  news: NEWS,
  total: 285,
  seen: '2026.12.24-3',
  unread: 1,
  hasFiles: true,
  team: 'Команда my-app',
  person: 'u1',
  ...own,
})

export const MESSAGES: VoiceMessage[] = [
  {
    id: 2,
    text: 'Не хватает отбора по способу оплаты: хочу видеть, сколько пришло по картам',
    page: 'Транзакции',
    state: 'done',
    at: '2026-12-23T18:40:00.000Z',
    files: [{ name: 'Снимок экрана.png', type: 'image/png', size: 48_000, url: '/api/voice/files/2/0' }],
    replies: [
      {
        id: 7,
        from: 'team',
        text: 'Сделали. В «Транзакциях» появился отбор по способу оплаты, а под ним сумма.',
        at: '2026-12-26T09:05:00.000Z',
        news: { version: '2026.12.26-1', date: '2026-12-26', title: 'Транзакции: отбор по оплате' },
        isUnread: true,
      },
    ],
  },
  {
    id: 1,
    text: 'Не вижу, какой склад выбран',
    page: 'Заявки',
    state: 'taken',
    at: '2026-12-19T07:12:00.000Z',
    files: [],
    replies: [],
  },
]

export const messageOf = (id: number, body: SendBody): VoiceMessage => ({
  id,
  text: body.text,
  page: body.page,
  state: 'open',
  at: '2026-12-26T12:00:00.000Z',
  files: [],
  replies: [],
})
