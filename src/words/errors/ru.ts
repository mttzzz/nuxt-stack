const either = (formats: readonly string[]) => new Intl.ListFormat('ru', { type: 'disjunction' }).format(formats)

export default {
  kinds: {
    network: 'Нет связи, попробуйте ещё раз',
    timeout: 'Сервер не отвечает, попробуйте ещё раз',
    unavailable: 'Сервис недоступен, попробуйте через минуту',
    unauthorized: 'Сессия кончилась, войдите заново',
  },
  unknownOutcome: 'Связь оборвалась. Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять',
  timedOut: 'Сервер не ответил в срок',

  /* Under these codes a project says its own words too, so the tab finds ours by the text itself. */
  signInFirst: 'Требуется авторизация',
  notAllowed: 'Недостаточно прав для выполнения операции',
  invalid: 'Ошибка валидации',
  internal: 'Произошла внутренняя ошибка. Попробуйте позже.',
  exists: 'Такая запись уже есть',
  badCharacter: 'Недопустимый символ в запросе',
  badRequest: 'Некорректные параметры запроса',
  noRecord: 'Не указана запись',

  /* By `data.code`. A word with values is said whatever the server has written; a plain one gives way to a text the project has marked. */
  refusals: {
    ACCOUNT_BANNED: 'Ваш аккаунт заблокирован',
    /* No mention of the session or the database: the person needs to know one thing, to retry later. */
    SESSION_UNAVAILABLE: 'Сервис временно недоступен, попробуйте ещё раз через минуту',
    ROUTE_NOT_FOUND: 'Такого адреса или метода нет. Если страница открыта давно, обновите её',
    BODY_TOO_LARGE: ({ limitMb }: { limitMb?: number }) =>
      limitMb === undefined ? 'Слишком большой запрос' : `Слишком большой запрос: сервер принимает до ${limitMb} МБ`,
    STALE_RECORD: 'Запись была изменена другим пользователем. Обновите данные и попробуйте снова.',
    OPERATION_KEY_INVALID: 'Негодный ключ операции',
    OPERATION_RUNNING: 'Это действие ещё выполняется, подождите',
    OPERATION_UNKNOWN: 'Неизвестно, выполнилось ли действие: проверьте, прежде чем повторять',
    OPERATION_KEY_REUSED: 'Под этим ключом уже отправляли другие данные',
    OPERATION_DONE: 'Действие уже выполнено',
    LIVE_UNAVAILABLE: 'Живые обновления сейчас недоступны',
    RIGHTS_CHANGING: 'Права меняются прямо сейчас, попробуйте ещё раз',
    READ_TOO_SLOW: 'Данные собираются слишком долго, попробуйте ещё раз',
    STORAGE_UNAVAILABLE: 'Хранилище временно недоступно, попробуйте ещё раз',
    /* The server names the parameter; to a person it says nothing. */
    INVALID_QUERY: () => 'Список запрошен с неверными параметрами. Сбросьте поиск и фильтры.',
    TOO_DEEP: 'Дальше список не листается: уточните поиск или фильтр',
    /* The same words for a foreign, an expired and a spent ticket: the database keeps no trace, and a stranger needs no hint. */
    UPLOAD_NOT_FOUND: ({ name }: { name?: string }) =>
      name === undefined
        ? 'Файл уже сохранён или ждал дольше суток. Обновите страницу и, если его там нет, загрузите ещё раз'
        : `Файл «${name}» не дошёл до хранилища, загрузите его ещё раз`,
    UPLOAD_DAMAGED: ({ name, formats }: { name: string; formats: readonly string[] }) =>
      `Файл «${name}» повреждён или это не ${either(formats)}`,
    UPLOADS_LIMIT: 'За сутки загружено слишком много файлов, которые так и не отправлены: попробуйте завтра',
  },
}
