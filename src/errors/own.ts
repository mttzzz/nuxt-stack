/* A REFUSAL IN THE PACKAGE'S OWN WORDS WITH VALUES IN THEM. A tab in another language than the server cannot tell such a text from one of the
   project, and its code proves nothing: projects use our codes too. So the refusal names the word and the values. */

import { HAS_LANGUAGES, type Said } from '../words/index.ts'
import { type AppErrorOptions, createAppError } from './server.ts'

export function createOwnError({ said, ...options }: AppErrorOptions & { said: Said | undefined }) {
  const error = createAppError(options)
  /* Without languages there is nobody to read it: the answer stays as it was. */
  return HAS_LANGUAGES && said ? Object.assign(error, { data: Object.assign({}, error.data, { said }) }) : error
}
