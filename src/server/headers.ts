/* ЗАЩИТНЫЕ ЗАГОЛОВКИ. Ставится только то, чего в готовом ответе нет: что бы ни поставил проект — `routeRules`, ручка, middleware или
   плагин, — оно остаётся. `routeRules` для этого не годятся: h3 применяет их после ручки и затирает её заголовки. */

export interface HeaderPolicy {
  /** `Content-Security-Policy` пакета: только `frame-ancestors`. */
  csp: string
  /** `X-Frame-Options` умеет лишь «никому» и «себе»: с чужим адресом в списке его нет вовсе, иначе он закрыл бы разрешённое. */
  frameOptions: 'DENY' | 'SAMEORIGIN' | undefined
}

export function headerPolicy(frameAncestors: readonly string[]): HeaderPolicy {
  const csp = `frame-ancestors ${frameAncestors.join(' ')}`
  if (csp === "frame-ancestors 'none'") return { csp, frameOptions: 'DENY' }
  return { csp, frameOptions: csp === "frame-ancestors 'self'" ? 'SAMEORIGIN' : undefined }
}

/* Своя политика проекта может держать `frame-ancestors` где угодно, в том числе во втором заголовке, склеенном запятой. */
const OWN_ANCESTORS = /(?:^|[;,])\s*frame-ancestors\b/iu

function setMissing(headers: Headers, name: string, value: string): void {
  if (!headers.has(name)) headers.set(name, value)
}

/** `isDev` — без HSTS: dev открывают и через туннель, а браузер запомнил бы «только HTTPS» на два года. */
export function applyHeaders(headers: Headers, { csp, frameOptions }: HeaderPolicy, isDev: boolean): void {
  setMissing(headers, 'x-content-type-options', 'nosniff')
  setMissing(headers, 'referrer-policy', 'strict-origin-when-cross-origin')
  /* По http браузер его не читает (RFC 6797), поэтому `X-Forwarded-Proto` не спрашиваем: без него HSTS пропал бы и на проде. */
  if (!isDev) setMissing(headers, 'strict-transport-security', 'max-age=63072000')

  /* Своё `frame-ancestors` или `X-Frame-Options` — решение проекта о фреймах: рядом с нашим `frame-ancestors` браузер `X-Frame-Options`
     не читает, и `DENY` проекта ослаб бы до `'self'`. Своя политика про другое нашей не мешает: браузер исполняет обе. */
  const own = headers.get('content-security-policy')
  if (!headers.has('x-frame-options') && (own === null || !OWN_ANCESTORS.test(own))) {
    headers.append('content-security-policy', csp)
    if (frameOptions !== undefined) headers.set('x-frame-options', frameOptions)
  }

  /* Метка рендерера Nuxt; своё значение проекта остаётся. */
  if (headers.get('x-powered-by') === 'Nuxt') headers.delete('x-powered-by')
  /* Без подсказки Windows 11 не отличить от 10. Не `Critical-CH`: с ним Chromium повторил бы первую навигацию. */
  if (headers.get('content-type')?.startsWith('text/html') === true) {
    setMissing(headers, 'accept-ch', 'Sec-CH-UA-Platform-Version')
  }
}
