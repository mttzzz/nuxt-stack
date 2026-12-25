/* СТРАНИЦЫ ИЗ `stack.openPages` на собранном сервере: в тесте проекта — по строке на адрес. */

export interface DocumentPageOptions {
  /** Слова, которые человек обязан прочесть на странице. */
  text: string
  /** Значения `data-stack-keep` у своих скриптов страницы, по порядку. Без списка их быть не должно. */
  scripts?: readonly string[]
  /** Код ответа: 404, если проверяется страница ошибки. */
  status?: number
}

/* Первую отрисовку занятая машина делает дольше, чем её ждёт гость, и он получает пустую оболочку. */
const FORM_WAIT_MS = 10_000
const RETRY_MS = 250

const APP_FILE = /[^"'\s(]*\/_nuxt\/[^"'\s)]+\.js\b/gu
/* Так текст экранирует Vue. */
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
  /** Метка каждого скрипта, а без неё — начало тега. */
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

/** Страница `'document'`: код, заголовок и текст на месте, скрипты — ровно свои, ни одного файла приложения. */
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

/** Страница `'form'` у гостя: поле ввода, заголовок и язык приходят в HTML, до всякого JavaScript. */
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
