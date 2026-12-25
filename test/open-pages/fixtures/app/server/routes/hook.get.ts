import { defineHandler } from 'nitro/h3'

/* Чужая система приходит без cookie, и страница входа ей не ответ. */
export default defineHandler(() => 'принято')
