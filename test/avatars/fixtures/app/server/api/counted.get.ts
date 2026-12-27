import { defineHandler } from 'nitro/h3'

import { counted } from '../utils/db'

export default defineHandler(() => counted)
