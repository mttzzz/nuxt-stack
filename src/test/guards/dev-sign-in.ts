import type { Checkout } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { calledImports, handlerFiles } from './imports.ts'
import { closing, findCalls, type Source } from './source.ts'

/* Ручка, которая впускает без письма с кодом. */
export const DEV_ROUTE = /(?:^|\/)dev[-_/]?(?:log[-_]?in|sign[-_]?in|otp)[^/]*(?:\.ts|\/)/iu
/* Признак dev или тестового стенда: в проде он ложен. */
const FLAG = String.raw`[\w$().]*(?:import\.meta\.dev|testMode|isDev)\b`
/* Отказ всем, кроме них: `!a && !b`, `!(a || b)` или `NODE_ENV === 'production'`. */
const CLOSED = new RegExp(
  String.raw`!\s*import\.meta\.dev\b|![\w$().]*testMode\b|!\s*\(\s*(?:${FLAG}\s*\|\|\s*)*${FLAG}\s*\)|NODE_ENV(?:'\])?\s*===?\s*(?<quote>["'])production\k<quote>`,
  'u',
)
const TEST_FLAG = /\bNUXT_TEST_MODE['"]?\s*[:=]\s*['"]?(?:1|true)\b/u

/* `if` с таким условием, чьё тело бросает или возвращает отказ. */
function hasGate(source: Source): boolean {
  return findCalls(source, /\bif\s*\(/gu).some(({ open, close }) => {
    if (!CLOSED.test(source.code.slice(open + 1, close))) return false
    const block = /^\s*\{/u.exec(source.bare.slice(close + 1))
    const end = block === null ? source.bare.indexOf('\n', close + 1) : closing(source.bare, close + block[0].length)
    return /\b(?:throw|return)\b/u.test(source.bare.slice(close + 1, end === -1 ? undefined : end))
  })
}

/* Ручка и то, что она зовёт: вход по коду собирают фабрикой модуля, а условие выносят в общий помощник. */
function isClosed(project: Checkout, file: string, depth: number): boolean {
  if (hasGate(project.source(file))) return true
  if (depth === 0) return false
  return [...calledImports(project, file).values()].some((called) => isClosed(project, called, depth - 1))
}

const devRoutes = (project: Checkout): string[] =>
  project.files('server/{api,routes}/**/*.ts').filter((file) => DEV_ROUTE.test(file))

/**
 * Dev-вход закрыт в проде. Он впускает под любым адресом без письма, поэтому отвечает только в `nuxt dev` и на тестовом стенде, а прод
 * тестового режима не включает: `runtimeConfig.testMode` переопределяет `NUXT_TEST_MODE` уже у собранного сервера.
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
