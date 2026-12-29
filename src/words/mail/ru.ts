import { plural } from '../plural.ts'

const minute = plural('ru', { one: 'минуту', few: 'минуты', other: 'минут' })

/* Letters go out without a page: whoever sends one names its language (`src/mail/code-letter.ts`). */
export default {
  title: 'Код для входа',
  subject: (title: string, name: string) => `${title} в ${name}`,
  valid: (minutes: number) => `Действует ${minutes} ${minute(minutes)}`,
  once: 'Подходит один раз',
  note: (valid: string) => `${valid}, подходит один раз. Не подошёл — запросите новый.`,
  notYou: 'Не запрашивали код?',
  unasked: 'Не обращайте внимания на это письмо: без кода войти нельзя.',
}
