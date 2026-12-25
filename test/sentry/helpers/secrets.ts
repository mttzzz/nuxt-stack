/* Made-up secrets of a real shape. Assembled from parts: the secret scanner would take a whole string
   in the source for someone's token. The tests also need them as variables because the code lines around
   a frame themselves end up both in the event and in the log. */

/** As it appears in the path of a Bot API address. */
export const BOT = ['bot1234567890', `AAH${'x0_-'.repeat(8)}`].join(':')

export const PRIVATE_TEXT = ['private', 'text'].join('-')

/** An unreachable Bot API. Quotes and spaces are not encoded: such an address is built by string concatenation. */
export const BOT_URL = `http://127.0.0.1:9/${BOT}/sendMessage?chat_id=1&text=see "${PRIVATE_TEXT}" now`

export const SIGNATURE = 'c5'.repeat(32)

/** Launch string of a Telegram Mini App. `encodeURIComponent` leaves the apostrophe and parentheses in the name as they are. */
const user = encodeURIComponent(`{"id":7,"first_name":"O'Brien (${PRIVATE_TEXT})"}`)
export const INIT_DATA = `query_id=AAF&user=${user}&auth_date=1700000000&hash=${SIGNATURE}`

/** The fragment with which Telegram opens the page. */
export const LAUNCH = `#tgWebAppData=${encodeURIComponent(INIT_DATA)}&tgWebAppVersion=7.0&x=1`
