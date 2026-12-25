import { env } from 'bun'
import { defineHandler } from 'nitro'

/* No import: `greet` is visible only if Nitro injects the names from `server/utils`. */
export default defineHandler(() => ({ greet: typeof greet, env: typeof env }))
