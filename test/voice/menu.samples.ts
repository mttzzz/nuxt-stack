/* The answers of `/api/voice` for the menu part, typed by what goes over the wire. */
import type { NewsCard, SendBody, VoiceFile, VoiceMessage, VoiceSummary } from '../../src/voice/types.ts'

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
  totals: [
    { to: '/orders', count: 100 },
    { to: '/documents', count: 80 },
    { to: '/', count: 5 },
    { to: null, count: 100 },
    /* No page of the menu: not counted. */
    { to: '/warehouse', count: 40 },
  ],
  seen: '2026.12.24-3',
  unread: 1,
  hasFiles: true,
  team: 'Команда my-app',
  person: 'u1',
  ...own,
})

const file = (id: string, name: string, type: string, size: number): VoiceFile => ({
  id,
  name,
  type,
  size,
  url: `/api/voice/files/${id}`,
})

export const TRANSCRIPT =
  'Вот смотрите, открываю отгрузки, тут двадцать строк, и чтобы понять, какая подписана, надо зайти в каждую накладную по отдельности, а это долго и неудобно, хочется видеть отметку прямо в строке.'

/* A recording of 42 seconds as a sent message has it. The stand serves it as a wave file. */
export const RECORDING: VoiceFile = {
  ...file('v1', 'Запись 26.12 22-41.webm', 'audio/wav', 336_000),
  recording: {
    seconds: 42,
    peaks: Array.from({ length: 64 }, (_, at) => 20 + ((at * 37) % 71)),
    transcript: TRANSCRIPT,
  },
}

/* Many files: a recording, thirteen pictures and four other files. */
export const CARGO: VoiceFile[] = [
  RECORDING,
  ...Array.from({ length: 13 }, (_, at) => file(`p${at}`, `Снимок ${at + 1}.png`, 'image/png', 410_000)),
  file('d1', 'Накладные за декабрь.xlsx', 'application/vnd.ms-excel', 1_250_000),
  file('d2', 'Акт сверки.pdf', 'application/pdf', 348_000),
  file('d3', 'Как я ищу отгрузку.mp4', 'video/mp4', 50_300_000),
  file('d4', 'Письмо клиента.eml', 'message/rfc822', 18_400),
]

export const MESSAGES: VoiceMessage[] = [
  {
    id: 2,
    text: 'Не хватает отбора по способу оплаты: хочу видеть, сколько пришло по картам',
    page: 'Транзакции',
    state: 'done',
    at: '2026-12-23T18:40:00.000Z',
    files: [{ id: 'f2', name: 'Снимок экрана.png', type: 'image/png', size: 48_000, url: '/api/voice/files/f2' }],
    replies: [
      {
        id: 7,
        from: 'team',
        files: [],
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
    takenAt: '2026-12-19T09:00:00.000Z',
    at: '2026-12-19T07:12:00.000Z',
    files: CARGO,
    replies: [],
  },
]

export const messageOf = (id: number, body: SendBody, at: string): VoiceMessage => ({
  id,
  text: body.text,
  page: body.page,
  state: 'open',
  at,
  files: [],
  replies: [],
})
