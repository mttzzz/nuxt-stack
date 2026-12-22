import { defineHandler } from 'nitro/h3'

import { hits } from '../utils/hits'

export default defineHandler(() => hits)
