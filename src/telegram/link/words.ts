/* WHAT THE BOT SAYS, in HTML. A project replaces any of these with its own; what it takes from its database it escapes itself. */

type Said = string | Promise<string>

export interface TelegramWords {
  /** After «Старт» of a link. */
  hello: (person: string) => Said
  /** `/start` without a link in a chat that is connected. */
  connected: (persons: readonly string[]) => Said
  /** `/start` without a link in a chat nobody is connected to. */
  start: () => Said
  /** A link that no longer works; `persons`: the logins the chat serves already, if any. */
  expired: (persons: readonly string[]) => Said
  /** After a disconnection, in the profile or by `/stop`, that leaves the chat serving nobody. */
  goodbye: (persons: readonly string[]) => Said
  /** After a disconnection in the profile while the chat still serves `others`. */
  stillHere: (gone: readonly string[], others: readonly string[]) => Said
  /** «Старт» in a chat another login has, where the project keeps a chat on one row only. */
  taken: () => Said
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
  expired: (persons) =>
    persons.length === 0
      ? 'Ссылка уже не действует. Откройте свой профиль на портале и нажмите «Подключить» ещё раз.'
      : 'Эта ссылка уже не действует. Сюда уже приходят сообщения портала; чтобы подключить ещё один вход, нажмите «Подключить» в его профиле ещё раз.',
  goodbye: () => 'Отключено: сообщения портала сюда больше не приходят.',
  stillHere: () => 'Один вход отключён. Сообщения других входов по-прежнему приходят сюда.',
  taken: () =>
    'Этот чат уже подключён к другому входу на портале. Отключите его там (или напишите здесь /stop) и нажмите «Подключить» ещё раз.',
  nothing: () => 'Здесь ничего не подключено, отключать нечего.',
  trial: () => '<b>Проверка связи</b>\n\nСообщения портала приходят сюда.',
  other: () => 'Я только присылаю сообщения портала и не читаю ответы.',
}
