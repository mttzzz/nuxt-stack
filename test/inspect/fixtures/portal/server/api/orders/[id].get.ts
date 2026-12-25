import { defineHandler } from 'nitro/h3'

/* The order has no warehouse yet, and the page shows that as is. */
export default defineHandler(() => ({ client: 'Анна Ковалёва', store: 'undefined' }))
