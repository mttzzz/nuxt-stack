import { spawnSync } from 'node:child_process'

import { at, list, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'

const CONFIG = 'drizzle.config.ts'

/**
 * The schema and the migrations agree. A column with no migration is invisible to both types and the build: the
 * query only fails on the live database. drizzle-kit itself compares them, against the last migration's
 * snapshot and without a database.
 */
export const migrationsGuard = defineGuard('Миграции', (project) => ({
  'для каждой правки схемы есть миграция'() {
    if (!project.exists(CONFIG)) return []
    const newest = project
      .files('drizzle/*/migration.sql')
      .at(-1)
      ?.replace(/\/migration\.sql$/u, '')
    if (newest !== undefined && !project.exists(`${newest}/snapshot.json`)) {
      return [
        `${newest}: нет snapshot.json, сверить схему не с чем — миграцию заводит bun run db:generate, SQL потом правят`,
      ]
    }
    const { stdout, stderr } = spawnSync(
      process.execPath,
      ['node_modules/drizzle-kit/bin.js', 'check', '--output', 'json'],
      /* The check does not open the database, but a config without a URL usually refuses to load. */
      { cwd: project.root, encoding: 'utf8', env: { POSTGRES_URL: 'postgres://localhost/none', ...process.env } },
    )
    const answer = stdout.split('\n').findLast((line) => line.startsWith('{'))
    if (answer === undefined) throw new Error(`drizzle-kit check не ответил:\n${stdout}${stderr}`)
    const report: unknown = JSON.parse(answer)
    return [
      ...(at(report, 'status') === 'ok' ? [] : [`${CONFIG}: ${JSON.stringify(at(report, 'error'))}`]),
      ...list(at(report, 'warnings')).map((warning) =>
        textAt(warning, 'kind') === 'schema_changed'
          ? `${CONFIG}: схема ушла от миграций — bun run db:generate`
          : `${CONFIG}: ${textAt(warning, 'message')}`,
      ),
    ]
  },
}))
