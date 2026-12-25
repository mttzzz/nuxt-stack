/* HTML BEFORE SENDING. A parser reads it, not a regex: a client's name with the word `<script` in the page description would take away
   everything up to the next tag. */

const UNMARKED = ':not([data-stack-keep])'
const OWN_STYLES = /<style\b[^>]*\sdata-stack-keep\b/u

const remove: HTMLRewriterTypes.HTMLRewriterElementContentHandlers = {
  element(tag) {
    tag.remove()
  },
}

/**
 * Safari paints not a single frame while there is little text on the page and a declared font has not
 * loaded — even a font none of whose letters appear on the page: the form is already in the HTML, but until
 * the code arrives the person looks at a blank screen
 * (`LocalFrameView::checkAndDispatchDidReachVisuallyNonEmptyState`). It counts an empty canvas as content.
 * The place is the start of `<body>`: inside the app Vue would find an extra node and render the page once
 * more.
 */
export const firstFrame: HTMLRewriterTypes.HTMLRewriterElementContentHandlers = {
  element(body) {
    body.prepend('<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>', {
      html: true,
    })
  },
}

/* The manifest belongs to the app: an icon saved from this page would open the sign-in. */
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
 * A page the app will not come to. `noScripts` removes Nuxt's own scripts from it, but modules, `app.head` and the project's plugins insert
 * others, and each one there is only noise or a screen over the finished text. So everything is cut except what is marked `data-stack-keep`,
 * rather than a list of known items. If the page has marked its own styles too, only they remain: it does not need the app's styles, and the
 * first frame would wait for them.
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

/** The shell without page data. */
export const withoutData = (shell: Response): Response =>
  new HTMLRewriter().on('#__NUXT_DATA__', remove).transform(shell)
