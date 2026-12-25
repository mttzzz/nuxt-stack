import { setupDeployGuard } from '../../../../src/deploy-guard/setup.ts'
import { setupVersion } from '../../../../src/version/setup.ts'
import { setupUnknownApi } from '../../../../src/version/unknown-api.ts'

/* One app in several builds: a rollout is pods of another build. The other two are the same as the first one:
   `optout` with Nuxt polling turned off, `bare` without the deploy guard. */
const { FIXTURE_BUILD: build = 'a' } = process.env
const release = build === 'b' ? 'b' : 'a'

export default defineNuxtConfig({
  modules: [
    (_options, nuxt) => {
      if (build !== 'bare') setupDeployGuard({ loadTimeoutMs: 0 }, nuxt)
      setupVersion(nuxt)
      setupUnknownApi(nuxt)
    },
  ],
  ssr: false,
  buildDir: `.nuxt/${build}`,
  buildId: `release-${release}`,
  compatibilityDate: '2026-12-01',
  future: { compatibilityVersion: 5 },
  experimental: build === 'optout' ? { checkOutdatedBuildInterval: false } : {},
  runtimeConfig: { public: { release } },
  /* Transitions and layouts, as in the projects: the previous page does not leave in the same tick. */
  app: { pageTransition: { name: 'page', mode: 'out-in' }, layoutTransition: { name: 'layout', mode: 'out-in' } },
  css: ['~/assets/transitions.css'],
  nitro: { preset: 'bun', output: { dir: `.output/${build}` } },
  hooks: {
    /* The test needs the page chunk at the moment of the transition, not in advance. */
    'build:manifest'(manifest) {
      for (const file of Object.values(manifest)) file.prefetch = false
    },
  },
  devtools: { enabled: false },
  telemetry: false,
})
