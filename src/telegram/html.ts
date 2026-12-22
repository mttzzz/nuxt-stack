/* ТЕКСТ ДЛЯ `parse_mode: HTML`. */

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/* Telegram считает длину после разбора: теги не в счёт, сущность — один знак. Знак вне BMP берём за два (длина строки в JS):
   как бы ни считал сервер, предел так не превысить. */
const LIMIT = 4096

/* Тег (в значении атрибута бывает `>`), сущность из тех, что понимает Telegram, или один знак целиком, с суррогатной парой. */
const TOKEN = /<(?:[^<>"']|"[^"]*"|'[^']*')*>|&(?:lt|gt|amp|quot|#\d+|#x[\da-f]+);|./gisu
const TAG = /^<(?<closing>\/?)(?<name>[a-z][\w-]*)/iu

function sizeOf(token: string): number {
  if (!token.startsWith('&') || token.length === 1) return token.length
  const code = token.startsWith('&#') ? Number(token.slice(2, -1).replace(/^x/iu, '0x')) : 0
  return code > 0xffff ? 2 : 1
}

/** Обрезает до предела сообщения, не разрывая ни тег, ни сущность; открытые теги закрывает. */
export function clipHtml(html: string): string {
  /* Видимых знаков не больше, чем всех. */
  if (html.length <= LIMIT) return html
  const open: string[] = []
  let visible = 0
  let clipped: string | undefined
  for (const match of html.matchAll(TOKEN)) {
    const [token] = match
    const tag = TAG.exec(token)?.groups
    if (tag !== undefined) {
      if (tag.closing) open.pop()
      else open.push(tag.name ?? '')
      continue
    }
    visible += sizeOf(token)
    if (visible < LIMIT) continue
    /* Отсюда многоточие уже не поместится: запоминаем место, а режем, только если текст и правда длиннее. */
    clipped ??= `${html.slice(0, match.index)}…${open
      .toReversed()
      .map((name) => `</${name}>`)
      .join('')}`
    if (visible > LIMIT) return clipped
  }
  return html
}
