import { either } from '../either.ts'
import type ru from './ru.ts'

const oneOf = either('en')

export default {
  refusals: {
    FILE_FORMAT: ({ name, formats }) => `The file “${name}” won’t work here. Allowed: ${oneOf(formats)}`,
    FILE_EMPTY: ({ name }) => `The file “${name}” is empty`,
    FILE_TOO_LARGE: ({ name, maxMb }) => `The file “${name}” is larger than ${maxMb} MB`,
    FILE_FAILED: ({ name }) => `The file “${name}” didn’t upload. Try again`,
    FILE_ANSWER: ({ name, text }) => `The file “${name}”: ${text}`,
  },
} satisfies typeof ru
