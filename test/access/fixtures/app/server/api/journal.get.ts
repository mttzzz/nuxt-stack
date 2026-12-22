import { defineHandler } from 'nitro/h3'

import { journal } from '../utils/journal'

export default defineHandler(() => journal)
