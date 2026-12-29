import { plural } from '../plural.ts'
import type ru from './ru.ts'

const minute = plural('en', { one: 'minute', other: 'minutes' })

export default {
  title: 'Sign-in code',
  subject: (title, name) => `${title} for ${name}`,
  valid: (minutes) => `Valid for ${minutes} ${minute(minutes)}`,
  once: 'Works once',
  note: (valid) => `${valid}, works once. If it doesn’t work, ask for a new one.`,
  notYou: 'Didn’t ask for a code?',
  unasked: 'Ignore this email: nobody can sign in without the code.',
} satisfies typeof ru
