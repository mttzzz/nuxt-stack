import { defineHandler } from 'nitro/h3'

import { codes } from '../utils/auth'

export default defineHandler((event) => codes.get(event.url.searchParams.get('email') ?? '') ?? '')
