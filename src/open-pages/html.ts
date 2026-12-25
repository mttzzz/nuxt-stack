/* HTML ПЕРЕД ОТПРАВКОЙ. Разбирает его парсер, а не регулярка: имя клиента со словом `<script` в описании страницы унесло бы всё до следующего
   тега. */

const UNMARKED = ':not([data-stack-keep])'
const OWN_STYLES = /<style\b[^>]*\sdata-stack-keep\b/u

const remove: HTMLRewriterTypes.HTMLRewriterElementContentHandlers = {
  element(tag) {
    tag.remove()
  },
}

/**
 * Safari не рисует ни кадра, пока текста на странице мало, а объявленный шрифт не загружен — даже тот, букв которого на ней нет: форма уже в
 * HTML, а человек до прихода кода смотрит на пустой экран (`LocalFrameView::checkAndDispatchDidReachVisuallyNonEmptyState`). Пустой холст он
 * считает содержимым. Место — начало `<body>`: внутри приложения Vue нашёл бы лишний узел и нарисовал страницу ещё раз.
 */
export const firstFrame: HTMLRewriterTypes.HTMLRewriterElementContentHandlers = {
  element(body) {
    body.prepend('<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>', {
      html: true,
    })
  },
}

/* Манифест — у приложения: значок, сохранённый с этой страницы, открывал бы вход. */
const APP_LINKS = new Set(['modulepreload', 'prefetch', 'manifest'])

function isForeign(link: HTMLRewriterTypes.Element, hasOwnStyles: boolean): boolean {
  const rel = link.getAttribute('rel')?.toLowerCase().split(/\s+/u) ?? []
  if (rel.some((word) => APP_LINKS.has(word))) return true
  if (rel.includes('stylesheet')) return hasOwnStyles
  if (!rel.includes('preload')) return false
  const as = link.getAttribute('as')
  return as === 'script' || (hasOwnStyles && (as === 'style' || as === 'font'))
}

/**
 * Страница, на которую приложение не приедет. Скрипты самого Nuxt убирает из неё `noScripts`, а чужие вставляют модули, `app.head` и плагины
 * проекта, и каждый там — только шум или экран поверх готового текста. Поэтому режется всё, кроме помеченного `data-stack-keep`, а не список
 * известных. Пометила страница и свои стили — остаются только они: стили приложения ей не нужны, а первый кадр ждал бы их.
 */
export async function withoutApp(response: Response): Promise<Response> {
  const html = await response.text()
  const hasOwnStyles = OWN_STYLES.test(html)
  const cleaner = new HTMLRewriter()
    .on('body', firstFrame)
    .on(`script${UNMARKED}`, remove)
    .on(`link${UNMARKED}`, {
      element(link) {
        if (isForeign(link, hasOwnStyles)) link.remove()
      },
    })
  if (hasOwnStyles) cleaner.on(`style${UNMARKED}`, remove)
  return new Response(cleaner.transform(html), response)
}

/** Оболочка без данных страницы. */
export const withoutData = (shell: Response): Response =>
  new HTMLRewriter().on('#__NUXT_DATA__', remove).transform(shell)
