/* The first screen of a live site as a guest sees it: how much came over the network and how much would have
   come if the build's compression had reached the browser.
   `bun scripts/first-screen.ts <url> <ready screen selector>…`: any number of pairs. */
import { brotliCompressSync, constants } from 'node:zlib'

import { chromium } from '@playwright/test'

import { describeFirstScreen, measureFirstScreen } from '../src/test/e2e/first-screen.ts'

/* Like Nitro's `compressPublicAssets`: brotli 11, and a file under a kilobyte is sent as is. */
async function builtSize(url: string): Promise<number> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: статус ${String(response.status)}`)
  const body = new Uint8Array(await response.arrayBuffer())
  if (body.byteLength < 1024) return body.byteLength
  const params = {
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
    [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
  }
  return brotliCompressSync(body, { params }).byteLength
}

const screens = process.argv.slice(2)
if (screens.length === 0 || screens.length % 2 === 1) {
  process.stderr.write('bun scripts/first-screen.ts <адрес> <селектор готового экрана>…\n')
  process.exit(1)
}

const browser = await chromium.launch()
for (let index = 0; index < screens.length; index += 2) {
  const [address = '', ready = ''] = screens.slice(index)
  const page = await browser.newPage()
  const screen = await measureFirstScreen(page, address, ready)
  await page.close()
  const code = screen.files.filter(({ kind }) => kind === 'js' || kind === 'css')
  const sizes = await Promise.all(code.map(({ url }) => builtSize(url)))
  const built = sizes.reduce((total, size) => total + size, 0) / 1024
  const came = screen.js + screen.css
  const { html, js, css, font, steps } = screen
  process.stdout.write(
    [
      address,
      `js ${js.toFixed(1)} КБ, css ${css.toFixed(1)}, шрифты ${font.toFixed(1)}, html ${html.toFixed(1)}; ждёт подряд ${String(steps)}`,
      `js и css: пришло ${came.toFixed(1)} КБ, в brotli 11 — ${built.toFixed(1)}: лишнего ${((came / built - 1) * 100).toFixed(1)} %`,
      describeFirstScreen(screen),
      '',
    ].join('\n'),
  )
}
await browser.close()
