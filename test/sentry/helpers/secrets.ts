/* Выдуманные секреты настоящей формы. Собраны из частей: целую строку в исходнике сканер секретов принял бы за чужой токен. Тестам они нужны
   переменными ещё и потому, что строки кода вокруг кадра сами попадают и в событие, и в журнал. */

/** Как стоит в пути адреса Bot API. */
export const BOT = ['bot1234567890', `AAH${'x0_-'.repeat(8)}`].join(':')

export const PRIVATE_TEXT = ['private', 'text'].join('-')

/** Недоступный Bot API. Кавычки и пробелы — без кодирования: такой адрес собирают склейкой строк. */
export const BOT_URL = `http://127.0.0.1:9/${BOT}/sendMessage?chat_id=1&text=see "${PRIVATE_TEXT}" now`

export const SIGNATURE = 'c5'.repeat(32)

/** Строка запуска Telegram Mini App. Апостроф и скобки в имени `encodeURIComponent` оставляет как есть. */
const user = encodeURIComponent(`{"id":7,"first_name":"O'Brien (${PRIVATE_TEXT})"}`)
export const INIT_DATA = `query_id=AAF&user=${user}&auth_date=1700000000&hash=${SIGNATURE}`

/** Фрагмент, с которым Telegram открывает страницу. */
export const LAUNCH = `#tgWebAppData=${encodeURIComponent(INIT_DATA)}&tgWebAppVersion=7.0&x=1`
