/* PAGES FROM `stack.openPages` on the built server: in the project's test, one line per address. */

export interface DocumentPageOptions {
  /** Words that a person must be able to read on the page. */
  text: string
  /** `data-stack-keep` values of the page's own scripts, in order. Without the list there must be none. */
  scripts?: readonly string[]
  /** Response status: 404 if the error page is being checked. */
  status?: number
}

/* A busy machine takes longer over the first render than a guest request waits for it, and the guest gets an empty shell. */
const FORM_WAIT_MS = 10_000
const RETRY_MS = 250

const APP_FILE = /[^"'\s(]*\/_nuxt\/[^"'\s)]+\.js\b/gu
/* This is how Vue escapes text. */
const ESCAPED: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const inHtml = (text: string): string => text.replaceAll(/[&<>"']/gu, (char) => ESCAPED[char] ?? char)

interface Page {
  status: number
  html: string
  title: string
  lang: string
  /** The mark of each script, or the start of the tag if it has none. */
  scripts: string[]
}

async function open(url: string): Promise<Page> {
  const response = await fetch(url, { headers: { accept: 'text/html' }, redirect: 'manual' })
  const page: Page = { status: response.status, html: await response.text(), title: '', lang: '', scripts: [] }
  new HTMLRewriter()
    .on('html', {
      element(tag) {
        page.lang = tag.getAttribute('lang') ?? ''
      },
    })
    .on('title', {
      text(chunk) {
        page.title += chunk.text
      },
    })
    .on('script', {
      element(tag) {
        const attributes = [...tag.attributes].map(([name, value]) => ` ${name}="${value}"`).join('')
        page.scripts.push(tag.getAttribute('data-stack-keep') ?? `<script${attributes}>`)
      },
    })
    .transform(page.html)
  return page
}

const bodyOf = ({ html }: Page): string => html.slice(Math.max(0, html.search(/<body\b/iu)))

function report(url: string, problems: readonly (string | false)[]): void {
  const found = problems.filter((problem) => problem !== false)
  if (found.length > 0) throw new Error(`${url}:\n${found.map((problem) => `  ✖ ${problem}`).join('\n')}`)
}

/** A `'document'` page: status, title and text in place, exactly its own scripts, not a single app file. */
export async function documentPage(
  url: string,
  { text, scripts = [], status = 200 }: DocumentPageOptions,
): Promise<void> {
  const page = await open(url)
  const files = [...new Set(page.html.match(APP_FILE))]
  report(url, [
    page.status !== status && `код ${String(page.status)} вместо ${String(status)}`,
    page.title.trim() === '' && 'нет <title>',
    !bodyOf(page).includes(inHtml(text)) && `на странице нет текста «${text}»`,
    page.scripts.join('\n') !== scripts.join('\n') &&
      `скрипты ${JSON.stringify(page.scripts)} вместо ${JSON.stringify(scripts)}`,
    files.length > 0 && `файлы приложения: ${files.join(', ')}`,
  ])
}

/** A `'form'` page for a guest: the input, title and language arrive in the HTML, before any JavaScript. */
export async function formPage(url: string): Promise<void> {
  const deadline = Date.now() + FORM_WAIT_MS
  let page = await open(url)
  while (!/<input\b/iu.test(bodyOf(page)) && Date.now() < deadline) {
    await Bun.sleep(RETRY_MS)
    page = await open(url)
  }
  report(url, [
    page.status !== 200 && `код ${String(page.status)} вместо 200`,
    !/<input\b/iu.test(bodyOf(page)) && 'в HTML нет поля ввода: сервер отдал пустую оболочку, причина — в его журнале',
    page.title.trim() === '' && 'нет <title>',
    page.lang === '' && 'нет языка страницы: <html lang>',
  ])
}
