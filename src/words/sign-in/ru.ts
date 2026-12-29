export default {
  email: 'Электронная почта',
  getCode: 'Получить код',
  sentTo: (address: string) => `Код отправлен на ${address}`,
  codeHint: 'Нет письма? Проверьте папку «Спам»',
  signIn: 'Войти',
  otherEmail: 'Другой email',
  sendAgain: 'Отправить ещё раз',
  againInSeconds: (seconds: number) => `Ещё раз через ${seconds} с`,
  againInMinutes: (minutes: number) => `Ещё раз через ${minutes} мин`,
  againInHours: (hours: number) => `Ещё раз через ${hours} ч`,
  /* One sentence: «… Подождите или <обновите страницу>.» */
  slow: 'Загрузка идёт дольше обычного. Подождите или',
  reload: 'обновите страницу',

  failed: { email: 'Не удалось отправить код', code: 'Не удалось войти' },
  tooOften: 'Слишком много запросов, попробуйте позже',
  codes: {
    INVALID_EMAIL: 'Проверьте адрес: в нём ошибка',
    INVALID_OTP: 'Неверный код',
    OTP_EXPIRED: 'Код истёк, запросите новый',
    TOO_MANY_ATTEMPTS: 'Слишком много попыток, запросите новый код',
    BANNED_USER: 'Пользователь деактивирован',
  },
  refusals: {
    CODE_QUOTA_EXCEEDED: 'Слишком много запросов кода для этого адреса, попробуйте позже',
    EMAIL_NOT_ALLOWED: 'Этой почты нет в портале. Проверьте, нет ли опечатки, или попросите доступ у администратора',
  },
}
