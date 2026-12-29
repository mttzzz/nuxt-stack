import { either } from '../either.ts'
import type ru from './ru.ts'

const oneOf = either('es')

export default {
  refusals: {
    FILE_FORMAT: ({ name, formats }) => `El archivo «${name}» no sirve aquí. Se permite: ${oneOf(formats)}`,
    FILE_EMPTY: ({ name }) => `El archivo «${name}» está vacío`,
    FILE_TOO_LARGE: ({ name, maxMb }) => `El archivo «${name}» pesa más de ${maxMb} MB`,
    FILE_FAILED: ({ name }) => `El archivo «${name}» no se subió. Inténtelo de nuevo`,
    FILE_ANSWER: ({ name, text }) => `El archivo «${name}»: ${text}`,
  },
} satisfies typeof ru
