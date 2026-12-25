/* SECURITY HEADERS. Only what the finished response lacks is set: whatever the project has set (`routeRules`, a handler, middleware or
   a plugin) stays. `routeRules` do not fit for this: h3 applies them after the handler and overwrites its headers. */

export interface HeaderPolicy {
  /** The package's `Content-Security-Policy`: only `frame-ancestors`. */
  csp: string
  /** `X-Frame-Options` can only say "nobody" or "self": with a foreign address listed it is omitted,
   * or it would block what is allowed. */
  frameOptions: 'DENY' | 'SAMEORIGIN' | undefined
}

export function headerPolicy(frameAncestors: readonly string[]): HeaderPolicy {
  const csp = `frame-ancestors ${frameAncestors.join(' ')}`
  if (csp === "frame-ancestors 'none'") return { csp, frameOptions: 'DENY' }
  return { csp, frameOptions: csp === "frame-ancestors 'self'" ? 'SAMEORIGIN' : undefined }
}

/* The project's own policy may have `frame-ancestors` anywhere, including in a second header joined with a comma. */
const OWN_ANCESTORS = /(?:^|[;,])\s*frame-ancestors\b/iu

function setMissing(headers: Headers, name: string, value: string): void {
  if (!headers.has(name)) headers.set(name, value)
}

/** `isDev`: no HSTS, since dev is also opened through a tunnel, and the browser would remember "HTTPS only" for two years. */
export function applyHeaders(headers: Headers, { csp, frameOptions }: HeaderPolicy, isDev: boolean): void {
  setMissing(headers, 'x-content-type-options', 'nosniff')
  setMissing(headers, 'referrer-policy', 'strict-origin-when-cross-origin')
  /* Over http the browser ignores it (RFC 6797), so we do not check `X-Forwarded-Proto`:
     without it HSTS would be lost in production too. */
  if (!isDev) setMissing(headers, 'strict-transport-security', 'max-age=63072000')

  /* An own `frame-ancestors` or `X-Frame-Options` is the project's decision about frames: next to our
     `frame-ancestors` the browser does not read `X-Frame-Options`, and the project's `DENY` would weaken
     to `'self'`. An own policy about other things does not conflict with ours: the browser enforces both. */
  const own = headers.get('content-security-policy')
  if (!headers.has('x-frame-options') && (own === null || !OWN_ANCESTORS.test(own))) {
    headers.append('content-security-policy', csp)
    if (frameOptions !== undefined) headers.set('x-frame-options', frameOptions)
  }

  /* The Nuxt renderer's mark; the project's own value stays. */
  if (headers.get('x-powered-by') === 'Nuxt') headers.delete('x-powered-by')
  /* Without the hint Windows 11 cannot be told from 10. Not `Critical-CH`: with it Chromium would repeat the first navigation. */
  if (headers.get('content-type')?.startsWith('text/html') === true) {
    setMissing(headers, 'accept-ch', 'Sec-CH-UA-Platform-Version')
  }
}
