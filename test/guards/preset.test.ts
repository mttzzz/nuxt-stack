import { afterAll, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* Общий конфиг линтера так, как его берёт проект: `extends` по пути в node_modules и настоящий `bun lint`. */

const dir = await mkdtemp(join(tmpdir(), 'lint-preset-'))
afterAll(() => rm(dir, { recursive: true, force: true }))

const files: Record<string, string> = {
  'package.json': '{ "name": "my-app", "private": true }\n',
  'tsconfig.json':
    '{ "compilerOptions": { "strict": true, "noEmit": true, "module": "preserve", "lib": ["ESNext", "DOM"], "allowImportingTsExtensions": true } }\n',
  '.oxlintrc.json': '{ "extends": ["./node_modules/@mttzzz/nuxt-stack/oxlint.json"] }\n',
  'a.ts': `import { b } from './b.ts'

const run = async (): Promise<number> => 1
run()
export const a = (): unknown => b
console.log(/(\\d+)/u.exec('1'))
`,
  /* Обещание, которого никто не ждёт, в тесте — такая же ошибка: он зелёный, что бы ни случилось. */
  'test/unit/a.test.ts': `const run = async (): Promise<number> => 1
run()
console.log('шаг')
`,
  'b.ts': `import { a } from './a.ts'

export const b = (): unknown => a
`,
}

it('приносит правила всех своих плагинов, проверку типов и строгость', async () => {
  /* Настоящий архив пакета: из его корня приезжает только названное в `files`. */
  const installed = join(dir, 'node_modules', '@mttzzz', 'nuxt-stack')
  await mkdir(installed, { recursive: true })
  const archive = join(dir, 'package.tgz')
  const pack = Bun.spawnSync([process.execPath, 'pm', 'pack', '--filename', archive], {
    cwd: join(import.meta.dirname, '../..'),
  })
  expect(pack.exitCode).toBe(0)
  expect(Bun.spawnSync(['tar', '-xzf', archive, '-C', installed, '--strip-components=1']).exitCode).toBe(0)
  await mkdir(join(dir, 'test/unit'), { recursive: true })
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(dir, name), text)))

  const lint = Bun.spawnSync([process.execPath, 'lint', '--no-script', '-f', 'unix'], { cwd: dir })
  const output = lint.stdout.toString()

  expect(lint.exitCode).toBe(1)
  for (const rule of [
    'import(no-cycle)',
    'typescript(no-floating-promises)',
    'eslint(no-console)',
    'eslint(prefer-named-capture-group)',
  ]) {
    expect(output).toContain(rule)
  }

  const inTests = output.split('\n').filter((line) => line.startsWith('test/'))
  expect(inTests).toHaveLength(1)
  expect(inTests[0]).toContain('typescript(no-floating-promises)')
})
