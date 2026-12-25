/* All the ways in which the projects respond with a zod validation refusal. */
import { defineHandler, getValidatedQuery as nitroQuery, HTTPError, readValidatedBody as nitroBody } from 'nitro/h3'
import { getValidatedQuery, readBody, readValidatedBody } from 'nuxt/server'
import { z } from 'zod'

const schema = z.object({ email: z.string('Укажите почту') })

export default defineHandler(async (event) => {
  switch (event.context.params?.way) {
    case 'body-schema':
      return readValidatedBody(event, schema)
    case 'body-parse':
      return readValidatedBody(event, (body) => schema.parse(body))
    case 'query-schema':
      return getValidatedQuery(event, schema)
    case 'query-parse':
      return getValidatedQuery(event, (query) => schema.parse(query))
    case 'nitro-body-parse':
      return nitroBody(event, (body) => schema.parse(body))
    case 'nitro-query-parse':
      return nitroQuery(event, (query) => schema.parse(query))
    case 'parse-async':
      return schema.parseAsync(await readBody(event))
    default:
      throw new HTTPError({ status: 400, message: schema.safeParse({}).error!.message })
  }
})
