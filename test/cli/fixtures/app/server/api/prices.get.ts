import { defineHandler } from 'nitro/h3'

/* Обёртку забыли: отвечает кому угодно. */
export default defineHandler(() => [{ id: 1, price: 100 }])
