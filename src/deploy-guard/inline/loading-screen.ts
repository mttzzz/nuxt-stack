import type { DeployGuardOptions, ScreenPalette } from '../types.ts'
import { fontOf, palettesOf } from './helpers.ts'

const colors = ({ bg, accent, muted }: ScreenPalette): string =>
  `--sdg-bg:${bg};--sdg-accent:${accent};--sdg-muted:${muted}`

/* Экран, пока приложение не смонтировано: едет entry или `waitForSession` ждёт сессию. Только HTML и CSS — он нужен раньше любого скрипта.
   Снимает его Nuxt, когда готова первая страница.

   - Сразу виден один фон: точки ждут 0,6 с, и быстрая загрузка не мигает. `visibility`, а не только `opacity`: до невидимой ссылки не
     дойти и с клавиатуры.
   - Стили раньше разметки: браузер вправе показать страницу, разобрав её до середины.
   - Пустой `<canvas>` — ради Safari. Пока содержимого мало, а объявленные веб-шрифты не загружены, WebKit ничего не рисует: ни этот экран, ни
     само приложение (`LocalFrameView::checkAndDispatchDidReachVisuallyNonEmptyState`). Холст он считает содержимым.
   - Тему выбирает так же, как `openScreen` (helpers.ts): класс на <html>, без него — система; `light` главнее `dark`.
   - `z-index` ниже экранов guard и оверлея ошибок Vite. */
export function buildLoadingScreen(theme: DeployGuardOptions['theme']): string {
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
  /* `<` в значении не закроет тег: в CSS он пишется и так. */
  return `<style>${css.replaceAll('<', String.raw`\3c `)}</style>
<div data-sdg-loading role="status" aria-busy="true" aria-label="Загрузка">
  <canvas aria-hidden="true"></canvas>
  <div><i></i><i></i><i></i></div>
  <p>Загрузка идёт дольше обычного. Подождите или <a href="">обновите страницу</a>.</p>
</div>`
}
