/* TEXT FOR `parse_mode: HTML`. */

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/* Telegram counts length after parsing: tags don't count, an entity is one character. A non-BMP
   character counts as two (JS string length): however the server counts, the limit can't be exceeded. */
const LIMIT = 4096

/* A tag (an attribute value may contain `>`), an entity of those Telegram understands, or one whole character, with its surrogate pair. */
const TOKEN = /<(?:[^<>"']|"[^"]*"|'[^']*')*>|&(?:lt|gt|amp|quot|#\d+|#x[\da-f]+);|./gisu
const TAG = /^<(?<closing>\/?)(?<name>[a-z][\w-]*)/iu

function sizeOf(token: string): number {
  if (!token.startsWith('&') || token.length === 1) return token.length
  const code = token.startsWith('&#') ? Number(token.slice(2, -1).replace(/^x/iu, '0x')) : 0
  return code > 0xffff ? 2 : 1
}

/** Clips to the message limit without breaking a tag or an entity; closes open tags. */
export function clipHtml(html: string): string {
  /* There are no more visible characters than characters in total. */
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
    /* From here on the ellipsis no longer fits: remember the spot, but cut only if the text really is longer. */
    clipped ??= `${html.slice(0, match.index)}…${open
      .toReversed()
      .map((name) => `</${name}>`)
      .join('')}`
    if (visible > LIMIT) return clipped
  }
  return html
}
