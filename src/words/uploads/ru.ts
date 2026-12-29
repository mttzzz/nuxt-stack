import { either } from '../either.ts'

const oneOf = either('ru')

/** What a rule knows of a file. */
export interface FileValues {
  name: string
  formats: readonly string[]
  maxMb: number
}

/* Of what a server says to a tab that uploads nothing, the words are in ../errors. */
export default {
  refusals: {
    FILE_FORMAT: ({ name, formats }: FileValues) => `Файл «${name}» не подходит: нужен ${oneOf(formats)}`,
    FILE_EMPTY: ({ name }: FileValues) => `Файл «${name}» пустой`,
    FILE_TOO_LARGE: ({ name, maxMb }: FileValues) => `Файл «${name}» больше ${maxMb} МБ`,
    FILE_FAILED: ({ name }: { name: string }) => `Файл «${name}» не загрузился, попробуйте ещё раз`,
    FILE_ANSWER: ({ name, text }: { name: string; text: string }) => `Файл «${name}»: ${text}`,
  },
}
