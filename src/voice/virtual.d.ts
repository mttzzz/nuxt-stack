/* Modules that `setup.ts` puts into the server build. */

declare module '#nuxt-stack/voice/project' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  const voice: import('./server.ts').Voice
  export default voice
}

declare module '#nuxt-stack/voice/build' {
  export const project: string
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const news: readonly import('./types.ts').NewsFile[]
}

/* The template of `setupChatWords`. */
declare module '#nuxt-stack/voice/chat' {
  export const title: string
  export const write: string
}
