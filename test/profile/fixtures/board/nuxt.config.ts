/* Six invented portals on one page of `/profile`: `?portal=`. The server of voice and of pictures is not here: the test answers
   `/api/voice` and `/api/avatars`. `FIXTURE_VOICE=off` is a portal without `/voice`. */
const hasVoice = process.env.FIXTURE_VOICE !== 'off'

export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  compatibilityDate: '2026-12-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: { head: { htmlAttrs: { lang: 'ru' }, title: 'my-app' } },
  ui: { fonts: false, experimental: { componentDetection: true } },
  runtimeConfig: { public: { hasVoice } },
  icon: { clientBundle: { scan: { globInclude: ['app/**/*.{vue,ts}'] } } },
  nitro: { preset: 'bun' },
  stack: {
    sentry: false,
    search: false,
    avatars: true,
    profile: true,
    voice: hasVoice ? { news: 'changelog' } : false,
  },
})
