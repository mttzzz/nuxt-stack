import { plural } from '../plural.ts'
import type ru from './ru.ts'

const minute = plural('es', { one: 'minuto', other: 'minutos' })

export default {
  title: 'Código para iniciar sesión',
  subject: (title, name) => `${title} en ${name}`,
  valid: (minutes) => `Válido por ${minutes} ${minute(minutes)}`,
  once: 'Sirve una sola vez',
  note: (valid) => `${valid}, sirve una sola vez. Si no funciona, pida uno nuevo.`,
  notYou: '¿No pidió un código?',
  unasked: 'Ignore este correo: sin el código nadie puede entrar.',
} satisfies typeof ru
