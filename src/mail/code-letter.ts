/* ПИСЬМО С ОДНОРАЗОВЫМ КОДОМ: тема, HTML и текст. Почтовые клиенты понимают таблицы и стили в атрибутах, поэтому вёрстка такая; картинок
   и шрифтов письмо не грузит. Карточка тёмная в любой почте. Отправляет его проект. */

export interface LetterBrand {
  /** Название в шапке и в теме: адрес сайта или имя. */
  name: string
  url: string
  /** Основной цвет и второй: им — точки названия и первая половина кода. На фоне карточки оба должны читаться. */
  colors: readonly [string, string]
  /** Фон и рамка карточки. */
  card?: { background: string; border: string }
}

export interface CodeLetterOptions {
  code: string
  brand: LetterBrand
  /** Сколько живёт код — `expiresIn` плагина `emailOTP`, по умолчанию 300. */
  expiresInSeconds?: number
  /** Для чего код: подпись над ним. */
  title?: string
  /** По умолчанию — `title` и название. */
  subject?: string
  /** Что делать тому, кто кода не просил. */
  unasked?: string
  /** Показать код в строке предпросмотра: с ней он виден и в уведомлении на заблокированном экране. */
  previewCode?: boolean
}

export interface CodeLetter {
  subject: string
  html: string
  text: string
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const escapeHtml = (value: string): string => value.replaceAll(/[&<>"']/gu, (character) => ESCAPES[character]!)

const MINUTES = new Intl.PluralRules('ru')
const MINUTE_FORMS: Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> = { one: 'минуту', few: 'минуты' }

function lifetime(seconds: number): string {
  const minutes = Math.max(1, Math.floor(seconds / 60))
  return `Действует ${minutes} ${MINUTE_FORMS[MINUTES.select(minutes)] ?? 'минут'}`
}

export function codeLetter({
  code,
  brand: { name, url, colors, card = { background: '#17161f', border: '#2a2830' } },
  expiresInSeconds = 300,
  title = 'Код для входа',
  subject: ownSubject,
  unasked = 'Не обращайте внимания на это письмо: без кода войти нельзя.',
  previewCode = true,
}: CodeLetterOptions): CodeLetter {
  /* Перевод строки в теме — это ещё один заголовок письма. */
  const subject = (ownSubject ?? `${title} в ${name}`).replaceAll(/\p{Cc}/gu, ' ')
  const [main, second] = colors
  const life = lifetime(expiresInSeconds)
  const half = Math.ceil(code.length / 2)
  /* На телефоне в 320 пикселей внутри карточки остаётся 230, а жирная буква бывает шириной в 0,6 своего размера. */
  const nameSize = Math.min(28, Math.floor(230 / (0.6 * name.length)))
  const nameHtml = name.split('.').map(escapeHtml).join(`<span style="color:${second}">.</span>`)
  const rule = (margin: string): string =>
    `<div style="border-top:1px solid ${card.border};margin:${margin};line-height:0;font-size:0">&nbsp;</div>`

  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="only light">
<meta name="supported-color-schemes" content="only light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0">
<div style="display:none;overflow:hidden;max-height:0;opacity:0">${escapeHtml(previewCode ? `${title}: ${code}` : life)}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation"><tr><td align="center" style="padding:32px 16px">
<table width="480" cellpadding="0" cellspacing="0" border="0" role="presentation" bgcolor="${card.background}" style="max-width:480px;width:100%;background-color:${card.background};border:1px solid ${card.border};border-radius:16px"><tr><td align="center" style="padding:36px 28px 32px;font-family:Manrope,Helvetica,Arial,sans-serif;text-align:center">
<a href="${escapeHtml(url)}" style="font-size:${nameSize}px;font-weight:700;letter-spacing:-0.01em;text-decoration:none;white-space:nowrap;color:${main}">${nameHtml}</a>
${rule('24px 0 28px')}
<p style="margin:0 0 14px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#a3a1ad">${escapeHtml(title)}</p>
<p style="margin:0 0 8px;padding-left:0.2em;font-family:'Courier New',Consolas,monospace;font-size:44px;line-height:1.1;font-weight:700;letter-spacing:0.2em;white-space:nowrap"><span style="color:${second}">${escapeHtml(code.slice(0, half))}</span><span style="color:${main}">${escapeHtml(code.slice(half))}</span></p>
${rule('28px 0 20px')}
<p style="margin:0;font-size:13px;line-height:1.5;color:#a3a1ad">${life} · Подходит один раз</p>
<p style="margin:8px 0 0;font-size:12px;line-height:1.5;color:#9391a0">Не запрашивали код?<br>${escapeHtml(unasked)}</p>
</td></tr></table>
</td></tr></table>
</body>
</html>
`
  const text = `${subject}: ${code}

${life}, подходит один раз. Не подошёл — запросите новый.

Не запрашивали код? ${unasked}
`
  return { subject, html, text }
}
