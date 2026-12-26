/* Believable samples for the page parts, typed by what goes over the wire. */

import type { InboxMessage, NewsEntry, VoiceLaunch } from '../../src/voice/types.ts'

/** A news entry rendered the way the server renders a file: from markdown. */
function entry(
  version: string,
  title: string,
  markdown: string,
  extra: Partial<Pick<NewsEntry, 'to' | 'try'>> = {},
): NewsEntry {
  const [day = ''] = version.split('-')
  const item = /^- (?<item>.+)$/mu.exec(markdown)?.groups?.item ?? title
  /* The line of the card is plain words: no links, no marks of code. */
  const line = item.replaceAll(/\[(?<words>[^\]]*)\]\([^)]*\)/gu, '$<words>').replaceAll('`', '')
  return { version, date: day.replaceAll('.', '-'), title, line, html: Bun.markdown.html(markdown), ...extra }
}

const RECENT: NewsEntry[] = [
  entry(
    '2026.12.26-9',
    'Следующий вопрос — не дожидаясь ответа',
    '- Пока ассистент отвечает, пишите дальше: вопрос уйдёт сам.\n- Очередь видна под полем ввода, из неё вопрос можно убрать.',
    { to: '/chat', try: 'Попробовать в чате' },
  ),
  entry(
    '2026.12.26-8',
    'Сайт рядом с чатом',
    'Слева беседа, справа обычная вкладка: ассистент видит ту же страницу.\n\n- [Открыть браузер](/browser) можно из меню беседы.\n- Подробности — [в справке](https://example.com/help).',
    { to: '/browser', try: 'Открыть браузер' },
  ),
  entry(
    '2026.12.24-1',
    'Чат и генератор медиа стали понятнее',
    '- Видно, прочитан ли файл, какой голос и размер выбраны.\n- Ошибка отправки пишется рядом с сообщением.',
    { to: '/media', try: 'Открыть генератор' },
  ),
  entry(
    '2026.12.22-3',
    'Транзакции: отбор по модели',
    '- Появился отбор по модели, а под ним сумма за выбранный период.',
    { to: '/transactions', try: 'Открыть транзакции' },
  ),
  entry(
    '2026.12.19-2',
    'Файлы можно перетащить в окно',
    '- Перетащите файл в любое место беседы.\n- Снимок экрана вставляется клавишами `Ctrl+V`.',
  ),
]

const TOPICS = [
  'Поиск по беседам отвечает быстрее',
  'Отчёт за месяц выгружается в таблицу',
  'Уведомления приходят в один раз, а не трижды',
  'Фильтр по дате помнится между заходами',
  'Карточка заказа открывается в боковой панели',
  'Тёмная тема в письмах',
  'Клавиатурные сокращения в таблицах',
]

/** Entries older than the recent ones, so that the feed has `count` in total. Versions fall by one day each. */
function older(count: number): NewsEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(Date.UTC(2026, 11, 18 - index))
    const version = `${day.toISOString().slice(0, 10).replaceAll('-', '.')}-1`
    const topic = TOPICS[index % TOPICS.length]!
    return entry(
      version,
      `${topic} · ${String(count - index)}`,
      `- ${topic}: мелочь, о которой просили.\n- Ничего настраивать не нужно.${index % 3 === 0 ? '\n\nЕсли что-то выглядит не так, напишите нам через «Сказать, что неудобно».' : ''}`,
    )
  })
}

/** The whole feed, the newest first. */
export const feed = (count = 240): NewsEntry[] => [...RECENT, ...older(count - RECENT.length)]

const at = (day: string, time: string): string => `${day}T${time}:00+03:00`

export function inboxMessages(): InboxMessage[] {
  return [
    {
      id: 8,
      text: 'Не хватает отбора по модели: хочу видеть, сколько ушло на Claude',
      page: 'Транзакции',
      path: '/transactions?period=2026-12',
      state: 'open',
      at: at('2026-12-26', '21:40'),
      files: [{ id: 'f8', name: 'Снимок экрана.png', type: 'image/png', size: 182_000, url: '/api/voice/files/f8' }],
      replies: [],
      author: { id: 'u1', name: 'Анна Иванова', email: 'anna@example.com', note: 'ООО «Ромашка»' },
      context: [
        { label: 'Период', value: 'Декабрь 2026' },
        { label: 'Экран', value: '1440×900, тёмная тема' },
        { label: 'Версия', value: '2026.12.26-8, Chrome 159' },
      ],
    },
    {
      id: 7,
      text: 'Не вижу, какой голос выбран',
      page: 'Генератор медиа',
      path: '/media',
      state: 'taken',
      at: at('2026-12-19', '10:12'),
      files: [],
      replies: [],
      author: { id: 'u2', name: 'Пётр Петров', email: 'petr@example.com', note: 'Личный аккаунт' },
      context: [
        { label: 'Экран', value: '390×844, светлая тема' },
        { label: 'Версия', value: '2026.12.19-2, Safari 27' },
      ],
    },
    {
      id: 6,
      text: 'Письмо поставщику получилось слишком официальным, можно покороче?',
      page: 'Чаты',
      path: '/chat/6',
      state: 'answered',
      at: at('2026-12-18', '15:02'),
      files: [],
      replies: [
        {
          id: 61,
          from: 'team',
          files: [],
          text: 'Напишите в конце запроса «коротко и без канцелярита» — ассистент так и сделает.',
          at: at('2026-12-18', '16:30'),
        },
      ],
      author: { id: 'u3', name: 'Мария Смирнова', email: 'maria@example.com', note: 'ООО «Ромашка»' },
      context: [{ label: 'Экран', value: '1920×1080, светлая тема' }],
    },
    ...Array.from({ length: 5 }, (_, index): InboxMessage => ({
      id: 5 - index,
      text:
        ['Хочу видеть расход по дням', 'Не открывается файл из письма', 'Кнопка «Отправить» уезжает под клавиатуру'][
          index % 3
        ] ?? 'Неудобно',
      page: 'Профиль',
      path: '/profile',
      state: 'done',
      at: at('2026-12-10', `1${String(index)}:00`),
      files: [],
      replies: [
        {
          id: 40 + index,
          from: 'team',
          files: [],
          text: 'Сделали.',
          at: at('2026-12-12', '12:00'),
          news: { version: '2026.12.22-3', date: '2026-12-22', title: 'Транзакции: отбор по модели' },
        },
      ],
      author: { id: `u${String(10 + index)}`, name: index === 4 ? null : 'Олег Кузнецов' },
      context: [],
    })),
  ]
}

export function launches(): VoiceLaunch[] {
  const pick = (version: string, title: string): VoiceLaunch['entry'] => ({ version, date: '2026-12-24', title })
  return [
    {
      id: 3,
      version: '2026.12.24-1',
      entry: pick('2026.12.24-1', 'Чат и генератор медиа стали понятнее'),
      startedAt: at('2026-12-24', '12:00'),
      expiresAt: at('2026-12-31', '12:00'),
      endedAt: null,
      status: 'active',
      shown: 17,
    },
    {
      id: 2,
      version: '2026.12.19-2',
      entry: pick('2026.12.19-2', 'Файлы можно перетащить в окно'),
      startedAt: at('2026-12-19', '11:00'),
      expiresAt: at('2026-12-26', '11:00'),
      endedAt: at('2026-12-24', '12:00'),
      status: 'replaced',
      shown: 42,
    },
    {
      id: 1,
      version: '2026.11.30-1',
      entry: null,
      startedAt: at('2026-11-30', '09:00'),
      expiresAt: at('2026-12-07', '09:00'),
      endedAt: at('2026-12-01', '09:00'),
      status: 'withdrawn',
      shown: 3,
    },
  ]
}
