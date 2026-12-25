import { defineHandler } from 'nitro/h3'

/* The wrapper was forgotten: it answers anyone. */
export default defineHandler(() => [{ id: 1, price: 100 }])
