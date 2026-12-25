import { defineHandler } from 'nuxt/server'

import { randomText } from '../../random-text.ts'

const font = Buffer.from(randomText('brand', 8), 'base64')

export default defineHandler((event) => {
  event.res.headers.set('content-type', 'font/woff2')
  return font
})
