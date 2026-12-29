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

  /* By `data.code` alone. */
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
  },
}
