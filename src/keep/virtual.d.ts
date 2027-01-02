/* Aliases of the module: what draws the word about what has come back, or its stand-in without Nuxt UI. */

declare module '#nuxt-stack/keep/draw' {
  /* oxlint-disable typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export function draw(
    work: import('./types.ts').KeptWork,
    late: import('./keepers.ts').Late,
    form?: HTMLElement,
  ): () => void
  /** About windows that are closed. */
  export function drawLeft(late: import('./keepers.ts').Late): void
  /* oxlint-enable typescript/consistent-type-imports */
}

/* The template of `setupKeep`. */
declare module '#nuxt-stack/keep/config' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const parts: import('./types.ts').KeepParts
  export const isDeaf: boolean
}
