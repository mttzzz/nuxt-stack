/* Header names shared by the server and the browser. */

/** The operation key in the request. */
export const KEY_HEADER = 'idempotency-key'

/** In a failure response: this is the key's own outcome, the next action takes a new one.
 * Without the header the tab retries with the same key. */
export const OUTCOME_HEADER = 'x-operation-outcome'
