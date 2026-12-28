/* What the server of a stand says of its reads; the page inspection asks. */

/** `{ [route]: texts of the queries }`, `GET /api/orders/:id`; only a stand of a portal with live messages has it. */
export const READS_PATH = '/__nuxt-stack/reads'
/** The route that has answered, in the answer itself. */
export const ROUTE_HEADER = 'x-nuxt-stack-route'

export type Reads = Readonly<Record<string, readonly string[]>>
