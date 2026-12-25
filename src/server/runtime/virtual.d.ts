/* Политика заголовков, которую `setupHeaders` кладёт в сборку. */
declare module '#nuxt-stack/headers' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- обычный импорт по относительному пути здесь запрещён (TS2439) */
  export const policy: import('../headers.ts').HeaderPolicy
}

/* Кого видно в поиске: `setupSearch`. */
declare module '#nuxt-stack/search' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- обычный импорт по относительному пути здесь запрещён (TS2439) */
  export const policy: import('../search.ts').SearchPolicy
}
