import { defineHandler, readBody } from 'nitro/h3'

import { stand } from '../utils/stand'

export default defineHandler(async (event) => Object.assign(stand, await readBody(event)))
