import type { DeployGuardOptions, ScreenPalette } from '../types.ts'
import { fontOf, palettesOf } from './helpers.ts'
import type { ScreenWords } from './words.ts'

const colors = ({ bg, accent, muted }: ScreenPalette): string =>
  `--sdg-bg:${bg};--sdg-accent:${accent};--sdg-muted:${muted}`

/* The screen shown while the app isn't mounted: the entry is still loading or `waitForSession` waits for the session. HTML and CSS only —
   it is needed before any script. Nuxt removes it when the first page is ready.

   - At first only the background is visible: the dots wait 0.6 s, so a fast load doesn't blink. `visibility`, not just `opacity`: an
     invisible link must not be reachable from the keyboard either.
   - Styles come before the markup: a browser may show a page after parsing only half of it.
   - The empty `<canvas>` is for Safari. While there is little content and the declared web fonts aren't loaded, WebKit paints nothing:
     neither this screen nor the app itself (`LocalFrameView::checkAndDispatchDidReachVisuallyNonEmptyState`). It counts a canvas as content.
   - The theme is chosen the same way as in `openScreen` (helpers.ts): the class on <html>, without it the system; `light` beats `dark`.
   - `z-index` is below the guard screens and the Vite error overlay. */
export function buildLoadingScreen(
  theme: DeployGuardOptions['theme'],
  { own, choice, say }: ScreenWords<'start'>,
): string {
  const { light, dark } = palettesOf(theme)
  const css = `
  [data-sdg-loading]{${colors(dark)};position:fixed;top:0;right:0;bottom:0;left:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 20px;background:var(--sdg-bg);color:var(--sdg-muted);font:${fontOf(theme)};text-align:center}
  @media (prefers-color-scheme:light){[data-sdg-loading]{${colors(light)}}}
  html.dark [data-sdg-loading]{${colors(dark)}}
  html.light [data-sdg-loading]{${colors(light)}}
  [data-sdg-loading] canvas{position:absolute;top:0;left:0;pointer-events:none}
  [data-sdg-loading] div{display:flex;animation:sdg-appear .25s .6s both}
  [data-sdg-loading] i{width:10px;height:10px;margin:0 4px;border-radius:50%;background:var(--sdg-accent);animation:sdg-pulse 1.4s ease-in-out infinite}
  [data-sdg-loading] i:nth-child(2){animation-delay:.15s}
  [data-sdg-loading] i:nth-child(3){animation-delay:.3s}
  [data-sdg-loading] p{margin:16px 0 0;text-wrap:balance;animation:sdg-appear .25s 8s both}
  [data-sdg-loading] a{color:inherit;text-decoration:underline;text-underline-offset:2px}
  @keyframes sdg-appear{from{opacity:0;visibility:hidden}}
  @keyframes sdg-pulse{0%,60%,100%{opacity:.25}20%{opacity:1}}
  @media (prefers-reduced-motion:reduce){[data-sdg-loading] i{animation:none;opacity:.6}}
`
  /* The words of another language: the markup above is drawn already, the script only puts them in. */
  const script = `
<script>(function () {${choice}
  var screen = document.querySelector('[data-sdg-loading]');
  screen.setAttribute('aria-label', ${say.label});
  screen.querySelector('p').innerHTML = ${say.slow};
})()</script>`
  /* `<` in a value won't close the tag: CSS allows writing it this way too. */
  return `<style>${css.replaceAll('<', String.raw`\3c `)}</style>
<div data-sdg-loading role="status" aria-busy="true" aria-label="${own.label}">
  <canvas aria-hidden="true"></canvas>
  <div><i></i><i></i><i></i></div>
  <p>${own.slow}</p>
</div>${choice && script}`
}
