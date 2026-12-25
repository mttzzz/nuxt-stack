/* The header policy that `setupHeaders` puts into the build. */
declare module '#nuxt-stack/headers' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const policy: import('../headers.ts').HeaderPolicy
}

/* Who is visible in search: `setupSearch`. */
declare module '#nuxt-stack/search' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const policy: import('../search.ts').SearchPolicy
}

/* What the server does not start without: `setupBootCheck`. */
declare module '#nuxt-stack/boot-check' {
  export const requiredEnv: readonly string[]
}
