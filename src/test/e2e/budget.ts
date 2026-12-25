/* Critical path budget: how many bytes over the network the browser downloads before the app starts. */
import { request as requestHttp } from 'node:http'
import { request as requestHttps } from 'node:https'

export interface CriticalPathBudgetOptions {
  /** Address of the test stand server: `stack.host`. */
  host: string
  /** The page whose shell is measured. */
  path?: string
  /** Ceilings in bytes of the compressed response. */
  budgets: { js: number; css: number }
  /** Foreign origins allowed to block rendering (`https://example.org`). Not included in the total. */
  allow?: readonly string[]
}

export interface CriticalPathResource {
  url: string
  bytes: number
  encoding: string
}

export interface CriticalPath {
  js: CriticalPathResource[]
  css: CriticalPathResource[]
}

interface Wire {
  status: number
  encoding: string
  body: Buffer
}

/* The response as it came over the network: `fetch` decompresses br and gzip, `node:http` leaves the body alone. */
function wireGet(url: URL, headers: Record<string, string>): Promise<Wire> {
  const request = url.protocol === 'https:' ? requestHttps : requestHttp
  const { promise, resolve, reject } = Promise.withResolvers<Wire>()
  request(url, { headers }, (response) => {
    const chunks: Buffer[] = []
    response.on('data', (chunk: Buffer) => chunks.push(chunk))
    response.on('error', reject)
    response.on('end', () => {
      resolve({
        status: response.statusCode ?? 0,
        encoding: response.headers['content-encoding'] ?? 'identity',
        body: Buffer.concat(chunks),
      })
    })
  })
    .on('error', reject)
    .end()
  return promise
}

/* What blocks startup: entry, `modulepreload`, styles and synchronous or module `<script src>`. */
function criticalAssets(html: string): { entry: string; scripts: string[]; styles: string[] } {
  const entry = /"#entry"\s*:\s*"(?<src>[^"]+)"/u.exec(html)?.groups?.src
  if (entry === undefined) throw new Error('в оболочке нет import map с #entry: это не сборка Nuxt')
  const scripts = [entry]
  const styles: string[] = []
  for (const [tag, element] of html.matchAll(/<(?<element>link|script)\b[^>]*>/giu)) {
    const attributes: Partial<Record<string, string>> = Object.fromEntries(
      Array.from(
        tag.matchAll(/\s(?<name>[\w-]+)(?:=(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s>]+)))?/gu),
        ({ groups: { name = '', double, single, bare } = {} }) => [name, double ?? single ?? bare ?? ''],
      ),
    )
    const { src, href, rel, async, nomodule } = attributes
    if (element === 'script') {
      if (src !== undefined && async === undefined && nomodule === undefined) scripts.push(src)
    } else if (href !== undefined) {
      if (rel === 'modulepreload') scripts.push(href)
      if (rel === 'stylesheet') styles.push(href)
    }
  }
  return { entry, scripts, styles }
}

/**
 * Measures the critical path of a page on the built server and fails if JS or CSS is over its ceiling, entry
 * is not served in brotli, or the shell waits for a foreign server. Returns the measurement per file.
 */
export async function criticalPathBudget({
  host,
  path = '/',
  budgets,
  allow = [],
}: CriticalPathBudgetOptions): Promise<CriticalPath> {
  const page = new URL(path, host)
  /* The shell of somebody who has signed in, if only by the look of the cookie: a guest is led away from a closed page by the server (`stack.openPages`). */
  const cookie = 'budget.session_token=none'
  const shell = await wireGet(page, { accept: 'text/html', 'accept-encoding': 'identity', cookie })
  if (shell.status !== 200) {
    throw new Error(`${page.href}: статус ${String(shell.status)}, а нужна оболочка со статусом 200`)
  }
  const { entry, scripts, styles } = criticalAssets(shell.body.toString('utf8'))
  /* The browser downloads a file once, wherever it is named: Nuxt puts entry in both import map and modulepreload. */
  const unique = (links: readonly string[]): URL[] =>
    Array.from(new Set(links.map((link) => new URL(link, page).href)), (href) => new URL(href))
  const allowed = new Set(allow.map((source) => new URL(source).origin))
  const foreign = unique([...scripts, ...styles]).filter(({ origin }) => origin !== page.origin && !allowed.has(origin))
  if (foreign.length > 0) {
    const list = foreign.map(({ href }) => href).join(', ')
    throw new Error(`${page.href} ждёт чужой сервер: ${list}. Нужное намеренно — в allow`)
  }
  /* An allowed foreign entry would drop out of the total, and the budget would be measuring nothing. */
  const entryUrl = new URL(entry, page)
  if (entryUrl.origin !== page.origin) throw new Error(`entry с чужого адреса (${entry}): стенд отдаёт сборку сам`)

  const measure = (links: readonly string[]): Promise<CriticalPathResource[]> =>
    Promise.all(
      unique(links)
        .filter(({ origin }) => origin === page.origin)
        .map(async (url) => {
          const { status, encoding, body } = await wireGet(url, { 'accept-encoding': 'br' })
          if (status !== 200) throw new Error(`${url.href}: статус ${String(status)}`)
          return { url: url.pathname, bytes: body.byteLength, encoding }
        }),
    )
  const [js, css] = await Promise.all([measure(scripts), measure(styles)])

  const sent = js.find(({ url }) => url === entryUrl.pathname)?.encoding
  if (sent !== 'br')
    throw new Error(`entry отдан как ${String(sent)}, а не br: нет заранее сжатых копий (compressPublicAssets)`)
  if (css.length === 0) throw new Error(`в оболочке ${page.href} нет ни одного стиля — мерить CSS нечего`)

  const over = [
    { kind: 'JS', resources: js, budget: budgets.js },
    { kind: 'CSS', resources: css, budget: budgets.css },
  ].flatMap(({ kind, resources, budget }) => {
    const bytes = resources.reduce((sum, resource) => sum + resource.bytes, 0)
    if (bytes <= budget) return []
    const files = resources
      .toSorted((left, right) => right.bytes - left.bytes)
      .map((file) => `${String(file.bytes).padStart(8)} ${file.encoding} ${file.url}`)
      .join('\n')
    return [`${kind} критического пути ${path}: ${String(bytes)} байт, бюджет ${String(budget)}\n${files}`]
  })
  if (over.length > 0) throw new Error(over.join('\n'))
  return { js, css }
}
