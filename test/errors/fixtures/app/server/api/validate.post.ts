import { defineHandler, readValidatedBody } from 'nuxt/server'
import { z } from 'zod'

export default defineHandler((event) => readValidatedBody(event, z.object({ email: z.string('Укажите почту') })))
