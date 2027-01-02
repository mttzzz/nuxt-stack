/* An app on the Home Screen of an iPhone begins with a blank picture of the phone's own: white on a phone in the light theme, whatever the
   app, and it stands until the first paint. Neither the manifest nor a style in `<head>` changes it, only a picture that the page had when it
   was put on the Home Screen, of exactly the size of the screen (iOS 27.3; any other is fetched and thrown away). So the page draws it itself, in its
   own ground. An app that is there already keeps what it has. */
const SELECTOR = 'link[rel="apple-touch-startup-image"]'
/** The ground glides to the other theme. */
const SETTLED_MS = 600

function groundOf(): string {
  const [body, root] = [document.body, document.documentElement].map((box) => getComputedStyle(box).backgroundColor)
  return body === 'rgba(0, 0, 0, 0)' ? root! : body!
}

export function offerStartupImage(): void {
  /* The project has pictures of its own. */
  if (document.querySelector(SELECTOR)) return
  const link = document.createElement('link')
  link.rel = 'apple-touch-startup-image'
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return
  canvas.width = Math.round(Math.min(screen.width, screen.height) * devicePixelRatio)
  canvas.height = Math.round(Math.max(screen.width, screen.height) * devicePixelRatio)
  let drawn: string | undefined
  function draw(): void {
    const ground = groundOf()
    if (ground === drawn) return
    drawn = ground
    context!.fillStyle = ground
    context!.fillRect(0, 0, canvas.width, canvas.height)
    link.href = canvas.toDataURL()
    document.head.append(link)
  }
  draw()
  let settled: ReturnType<typeof setTimeout> | undefined
  new MutationObserver(() => {
    clearTimeout(settled)
    settled = setTimeout(draw, SETTLED_MS)
  }).observe(document.documentElement, { attributeFilter: ['class'] })
}
