import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { type Changes, createProject, OPTIONS } from './project.ts'

const GUARDS = join(import.meta.dirname, '../../src/test/guards/index.ts')
const TEST = 'test/unit/infra/guards.test.ts'

const project = createProject()
afterAll(project.remove)

/** `bun test` in the project, the way a developer would run it. */
function runGuards(options: object, changes: Changes = {}): { status: number | null; output: string } {
  const source = `import { stackGuards } from '${GUARDS}'\n\nstackGuards(${JSON.stringify(options)})\n`
  const cwd = project.change({ ...changes, [TEST]: source })
  /* Bun prints less to an agent: skipped tests are not named. */
  const env = { ...process.env, AGENT: undefined, CLAUDECODE: undefined, REPL_ID: undefined }
  const { status, stdout, stderr } = spawnSync(process.execPath, ['test', `./${TEST}`], { cwd, encoding: 'utf8', env })
  return { status, output: `${stdout}${stderr}` }
}

describe('stackGuards', () => {
  it('в исправном проекте набор зелёный', () => {
    const { status, output } = runGuards(OPTIONS)
    expect(output).not.toContain('(fail)')
    expect(status).toBe(0)
  })

  it('поломка роняет прогон и говорит, что исправить', () => {
    const { status, output } = runGuards(OPTIONS, { 'services/imgproxy/Dockerfile': 'FROM oven/bun:latest\n' })
    expect(status).toBe(1)
    expect(output).toContain('✖ services/imgproxy/Dockerfile: FROM oven/bun:latest — нужен вид oven/bun:X.Y.Z')
  })

  it('выключенный гард не запускается, а причина видна в выводе', () => {
    const { status, output } = runGuards(
      { ...OPTIONS, imgproxy: { skip: 'картинок в проекте нет' } },
      { 'deploy/values-imgproxy.yaml': undefined, '.github/workflows/deploy-imgproxy.yml': undefined },
    )
    expect(output).toContain('(skip) imgproxy > выключен: картинок в проекте нет')
    expect(status).toBe(0)
  })

  it('выключить гард без причины нельзя', () => {
    const { status, output } = runGuards({ ...OPTIONS, imgproxy: { skip: '' } })
    expect(status).toBe(1)
    expect(output).toContain('stackGuards: imgproxy: { skip } без причины')
  })

  it('забытые обязательные настройки — отказ, а не молча пропущенный гард', () => {
    const { status, output } = runGuards({ ...OPTIONS, shutdownBudget: undefined })
    expect(status).toBe(1)
    expect(output).toContain("stackGuards: передайте настройки shutdownBudget или { skip: 'причина' }")
  })
})
