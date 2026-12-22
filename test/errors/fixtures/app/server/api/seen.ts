import { defineHandler } from 'nitro/h3'

import { thrown } from '../utils/thrown'

export default defineHandler(() => ({
  name: thrown.seen?.name,
  causeIsOriginal: thrown.seen !== undefined && thrown.seen.cause === thrown.original,
}))
