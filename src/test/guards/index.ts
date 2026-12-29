import { describe, it } from 'bun:test'

import { apiRoutesGuard, idleRoutesGuard } from './api-routes.ts'
import { authLogGuard } from './auth-log.ts'
import { browserTooltipsGuard } from './browser-tooltips.ts'
import { checkScriptsGuard } from './check-scripts.ts'
import { controlNamesGuard } from './control-names.ts'
import {
  deployWorkflowsGuard,
  envNumbersGuard,
  migrationJobGuard,
  oldChunksGuard,
  serviceAccountTokenGuard,
  shutdownBudgetGuard,
} from './delivery.ts'
import { devSignInGuard } from './dev-sign-in.ts'
import { emailCaseGuard } from './email-case.ts'
import { fetchDeadlineGuard } from './fetch-deadline.ts'
import { mutationFramesGuard } from './frames.ts'
import type { Guard } from './guard.ts'
import { iconNamesGuard } from './icons.ts'
import { bunVersionGuard, dockerfilesGuard } from './images.ts'
import { imgproxyGuard } from './imgproxy.ts'
import {
  errorPageGuard,
  formWordsGuard,
  keyboardClicksGuard,
  listSearchGuard,
  rejectedFilesGuard,
} from './interface.ts'
import { laneBucketsGuard, laneContractGuard, laneResetGuard } from './lane.ts'
import { formatConfigGuard, lintConfigGuard } from './lint-config.ts'
import { liveQueriesGuard } from './live-queries.ts'
import { liveReadsGuard } from './live-reads.ts'
import { liveTablesGuard } from './live-tables.ts'
import { messagesGuard } from './messages.ts'
import { migrationsGuard } from './migrations.ts'
import { clientDataGuard, routeShapeGuard, serverModulesGuard } from './modules.ts'
import { pgBossOnlyGuard, searchGuard, selfHostedFontsGuard, sentryIgnoreGuard } from './nuxt-config.ts'
import {
  declaredImportsGuard,
  editorSingletonsGuard,
  lockedCommitsGuard,
  nitroEntryGuard,
  pgBossPinGuard,
  playwrightGuard,
  sharpMuslGuard,
  vueSingletonsGuard,
} from './packages.ts'
import { pageWeightGuard } from './page-weight.ts'
import { pinnedVersionsGuard } from './pins.ts'
import { publicPagesGuard } from './public-pages.ts'
import { readNoticeGuard } from './read-notice.ts'
import { manifestReloadGuard } from './reload.ts'
import {
  drizzleFiltersGuard,
  drizzleJsonGuard,
  handlerWrappersGuard,
  routerParamsGuard,
  serverImportsGuard,
} from './server-code.ts'
import { floatingExpectsGuard, prePushGuard } from './test-code.ts'
import { themeSwitchGuard } from './theme-switch.ts'

export * from './api-routes.ts'
export * from './auth-log.ts'
export * from './browser-tooltips.ts'
export * from './check-scripts.ts'
export * from './control-names.ts'
export * from './delivery.ts'
export * from './dev-sign-in.ts'
export * from './email-case.ts'
export * from './fetch-deadline.ts'
export * from './frames.ts'
export * from './icons.ts'
export * from './images.ts'
export * from './imgproxy.ts'
export * from './interface.ts'
export * from './lane.ts'
export * from './lint-config.ts'
export * from './live-queries.ts'
export * from './live-reads.ts'
export * from './live-tables.ts'
export * from './messages.ts'
export * from './migrations.ts'
export * from './modules.ts'
export * from './nuxt-config.ts'
export * from './packages.ts'
export * from './page-weight.ts'
export * from './pins.ts'
export * from './public-pages.ts'
export * from './read-notice.ts'
export * from './reload.ts'
export * from './server-code.ts'
export * from './test-code.ts'
export * from './theme-switch.ts'

/** The set that `stackGuards` runs. */
export const STANDARD_GUARDS = {
  apiRoutes: apiRoutesGuard,
  authLog: authLogGuard,
  browserTooltips: browserTooltipsGuard,
  bunVersion: bunVersionGuard,
  checkScripts: checkScriptsGuard,
  clientData: clientDataGuard,
  controlNames: controlNamesGuard,
  declaredImports: declaredImportsGuard,
  deployWorkflows: deployWorkflowsGuard,
  devSignIn: devSignInGuard,
  dockerfiles: dockerfilesGuard,
  drizzleFilters: drizzleFiltersGuard,
  drizzleJson: drizzleJsonGuard,
  editorSingletons: editorSingletonsGuard,
  emailCase: emailCaseGuard,
  envNumbers: envNumbersGuard,
  errorPage: errorPageGuard,
  fetchDeadline: fetchDeadlineGuard,
  floatingExpects: floatingExpectsGuard,
  formatConfig: formatConfigGuard,
  formWords: formWordsGuard,
  handlerWrappers: handlerWrappersGuard,
  iconNames: iconNamesGuard,
  idleRoutes: idleRoutesGuard,
  imgproxy: imgproxyGuard,
  keyboardClicks: keyboardClicksGuard,
  laneBuckets: laneBucketsGuard,
  laneContract: laneContractGuard,
  laneReset: laneResetGuard,
  lintConfig: lintConfigGuard,
  liveQueries: liveQueriesGuard,
  listSearch: listSearchGuard,
  liveReads: liveReadsGuard,
  liveTables: liveTablesGuard,
  lockedCommits: lockedCommitsGuard,
  manifestReload: manifestReloadGuard,
  messages: messagesGuard,
  migrationJob: migrationJobGuard,
  migrations: migrationsGuard,
  mutationFrames: mutationFramesGuard,
  nitroEntry: nitroEntryGuard,
  oldChunks: oldChunksGuard,
  pageWeight: pageWeightGuard,
  pgBossOnly: pgBossOnlyGuard,
  pgBossPin: pgBossPinGuard,
  pinnedVersions: pinnedVersionsGuard,
  playwright: playwrightGuard,
  prePush: prePushGuard,
  publicPages: publicPagesGuard,
  readNotice: readNoticeGuard,
  rejectedFiles: rejectedFilesGuard,
  routerParams: routerParamsGuard,
  routeShape: routeShapeGuard,
  search: searchGuard,
  selfHostedFonts: selfHostedFontsGuard,
  sentryIgnore: sentryIgnoreGuard,
  serverImports: serverImportsGuard,
  serverModules: serverModulesGuard,
  serviceAccountToken: serviceAccountTokenGuard,
  sharpMusl: sharpMuslGuard,
  shutdownBudget: shutdownBudgetGuard,
  themeSwitch: themeSwitchGuard,
  vueSingletons: vueSingletonsGuard,
}

/** The guard does not fit the project, and why: `{ skip: 'emails still go through Bull' }`. */
export interface Skip {
  skip: string
}

type Standard = typeof STANDARD_GUARDS
type OptionsOf<Name extends keyof Standard> =
  Standard[Name] extends Guard<infer Args> ? (Args extends [] ? never : NonNullable<Args[0]>) : never
type NeedsOptions<Name extends keyof Standard> =
  Standard[Name] extends Guard<infer Args> ? ([] extends Args ? false : true) : never

export type StackGuardsOptions = {
  [Name in keyof Standard as NeedsOptions<Name> extends true ? Name : never]: OptionsOf<Name> | Skip
} & {
  [Name in keyof Standard as NeedsOptions<Name> extends true ? never : Name]?: OptionsOf<Name> | Skip
}

/** The whole set of guards with the project's settings. A guard can be turned off only with a reason, which shows in the test output. */
export function stackGuards(options: StackGuardsOptions): void {
  const settings = new Map<string, object>(Object.entries(options))
  for (const [name, guard] of Object.entries(STANDARD_GUARDS)) {
    const setting = settings.get(name)
    /* Required settings have no default, so `length` counts the second parameter too. */
    const isMissing = setting === undefined && guard.rules.length > 1
    if (setting !== undefined && 'skip' in setting) {
      describe(guard.title, () => {
        it.skipIf(Boolean(setting.skip))(`выключен: ${String(setting.skip)}`, () => {
          throw new Error(`stackGuards: ${name}: { skip } без причины`)
        })
      })
    } else if (isMissing) {
      describe(guard.title, () => {
        it('настроен', () => {
          throw new Error(`stackGuards: передайте настройки ${name} или { skip: 'причина' }`)
        })
      })
    } else {
      Reflect.apply(guard, undefined, setting === undefined ? [] : [setting])
    }
  }
}
