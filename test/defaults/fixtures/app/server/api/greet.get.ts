import { env } from 'bun'
import { defineHandler } from 'nitro'

/* Без импорта: виден `greet`, только если Nitro подставляет имена из `server/utils`. */
export default defineHandler(() => ({ greet: typeof greet, env: typeof env }))
