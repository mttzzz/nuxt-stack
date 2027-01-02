/* Aliases of the module: what draws the word about what has come back, or its stand-in without Nuxt UI. */

declare module '#nuxt-stack/keep/draw' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export function draw(work: import('./types.ts').KeptWork, form?: HTMLElement): () => void
}

/* The template of `setupKeep`. */
declare module '#nuxt-stack/keep/config' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const parts: import('./keepers.ts').KeepParts
}
