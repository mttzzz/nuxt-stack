import { defineHandler } from 'nitro/h3'

import { client } from '../utils/db'

/* Both the plugin and the endpoint use the database: its module goes into a shared chunk that the entry executes before its own code. */
export default defineHandler(() => ({ status: 'ok', max: client.options.max }))
