import { badRequestAppError } from '@mttzzz/nuxt-stack/errors/server'
import { defineHandler, readBody } from 'nitro/h3'

/* The code of the letter is 123456; 000000 is one whose time has passed. */
export default defineHandler(async (event) => {
  const { code } = (await readBody<{ code: string }>(event)) ?? { code: '' }
  if (code === '000000') throw badRequestAppError('Код устарел. Запросите новый')
  if (code !== '123456') throw badRequestAppError('Неверный код. Проверьте цифры в письме')
  return { ok: true }
})
