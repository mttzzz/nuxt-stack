import { defineHandler } from 'nitro/h3'

/* An external system comes without a cookie, and the sign-in page is no answer for it. */
export default defineHandler(() => 'принято')
