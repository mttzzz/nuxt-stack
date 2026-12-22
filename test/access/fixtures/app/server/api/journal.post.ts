import { defineHandler } from 'nitro/h3'

import { allow } from '../utils/journal'

export default defineHandler(() => {
  allow()
  return {}
})
