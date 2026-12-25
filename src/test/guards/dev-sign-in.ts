import type { Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { calledImports, handlerFiles } from './imports.ts'
import { closing, findCalls, type Source } from './source.ts'

/* An endpoint that lets you in without an email with a code. */
export const DEV_ROUTE = /(?:^|\/)dev[-_/]?(?:log[-_]?in|sign[-_]?in|otp)[^/]*(?:\.ts|\/)/iu
/* A flag of dev or the test stand: it is false in production. */
const FLAG = String.raw`[\w$().]*(?:import\.meta\.dev|testMode|isDev)\b`
/* A refusal to everyone but them: `!a && !b`, `!(a || b)` or `NODE_ENV === 'production'`. */
const CLOSED = new RegExp(
  String.raw`!\s*import\.meta\.dev\b|![\w$().]*testMode\b|!\s*\(\s*(?:${FLAG}\s*\|\|\s*)*${FLAG}\s*\)|NODE_ENV(?:'\])?\s*===?\s*(?<quote>["'])production\k<quote>`,
  'u',
)
const TEST_FLAG = /\bNUXT_TEST_MODE['"]?\s*[:=]\s*['"]?(?:1|true)\b/u

/* An `if` with such a condition whose body throws or returns a refusal. */
function hasGate(source: Source): boolean {
  return findCalls(source, /\bif\s*\(/gu).some(({ open, close }) => {
    if (!CLOSED.test(source.code.slice(open + 1, close))) return false
    const block = /^\s*\{/u.exec(source.bare.slice(close + 1))
    const end = block === null ? source.bare.indexOf('\n', close + 1) : closing(source.bare, close + block[0].length)
    return /\b(?:throw|return)\b/u.test(source.bare.slice(close + 1, end === -1 ? undefined : end))
  })
}

/* The endpoint and what it calls: sign-in by code is built by a module factory, and the condition is moved into a shared helper. */
function isClosed(project: Checkout, file: string, depth: number): boolean {
  if (hasGate(project.source(file))) return true
  if (depth === 0) return false
  return [...calledImports(project, file).values()].some((called) => isClosed(project, called, depth - 1))
}

const devRoutes = (project: Checkout): string[] =>
  project.files('server/{api,routes}/**/*.ts').filter((file) => DEV_ROUTE.test(file))

/**
 * Dev sign-in is closed in production. It lets you in under any address without an email, so it responds only
 * in `nuxt dev` and on the test stand, and production does not enable test mode: `NUXT_TEST_MODE` overrides
 * `runtimeConfig.testMode` even on an already built server.
 */
export const devSignInGuard = defineGuard('Dev-вход', (project) => ({
  'dev-вход отказывает всем, кроме dev и тестов'() {
    return devRoutes(project)
      .filter((route) => !handlerFiles(project, route).some((file) => isClosed(project, file, 2)))
      .map(
        (route) =>
          `${route}: вход без письма открыт всем — первым делом if (!import.meta.dev && !useRuntimeConfig().testMode) с 404`,
      )
  },
  'прод не включает тестовый режим'() {
    if (devRoutes(project).length === 0) return []
    return project
      .files('{deploy/**/*.{yaml,yml},Dockerfile,Dockerfile.host}')
      .filter((file) => TEST_FLAG.test(project.text(file).replaceAll(/^\s*#.*$/gmu, '')))
      .map((file) => `${file}: NUXT_TEST_MODE открывает dev-вход в проде — уберите`)
  },
}))
