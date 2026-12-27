/* WHAT THE BOT SAYS, in HTML. A project replaces any of these with its own; what it takes from its database it escapes itself. */

type Said = string | Promise<string>

export interface TelegramWords {
  /** After «Старт» of a link. */
  hello: (person: string) => Said
  /** `/start` in a chat that is connected, or a used link pressed again there. */
  connected: (persons: readonly string[]) => Said
  /** `/start` without a link in a chat nobody is connected to. */
  start: () => Said
  /** A link that no longer works. */
  expired: () => Said
  /** After the person disconnects, in the profile or by `/stop`. */
  goodbye: (persons: readonly string[]) => Said
  /** `/stop` in a chat nobody is connected to. */
  nothing: () => Said
  /** The trial message of the profile. */
  trial: (person: string) => Said
  /** Any other message to the webhook of the package. */
  other: () => Said
}

const UNDO = 'Отключить: /stop или в профиле на портале.'

export const DEFAULT_WORDS: TelegramWords = {
  hello: () => `Готово: сообщения портала будут приходить сюда.\n\n${UNDO}`,
  connected: () => `Уже подключено: сюда приходят сообщения портала.\n\n${UNDO}`,
  start: () => 'Чтобы подключить Telegram, откройте свой профиль на портале и нажмите «Подключить».',
  expired: () => 'Ссылка уже не действует. Откройте свой профиль на портале и нажмите «Подключить» ещё раз.',
  goodbye: () => 'Отключено: сообщения портала сюда больше не приходят.',
  nothing: () => 'Здесь ничего не подключено, отключать нечего.',
  trial: () => '<b>Проверка связи</b>\n\nСообщения портала приходят сюда.',
  other: () => 'Я только присылаю сообщения портала и не читаю ответы.',
}
