import { afterAll, expect, it } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { GREEN } from './project.ts'

/* The shared linter config the way a project uses it: `extends` by a path into node_modules and a real `bun lint`. */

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
  /* A promise that nobody awaits is just as much an error in a test: the test is green whatever happens. */
  'test/unit/a.test.ts': `const run = async (): Promise<number> => 1
run()
console.log('шаг')
`,
  'b.ts': `import { a } from './a.ts'

export const b = (): unknown => a
`,
}

it('приносит правила всех своих плагинов, проверку типов и строгость', async () => {
  /* A real package archive: only what is named in `files` arrives from its root. */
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

it('добавка для программ разрешает только печать и шаги по очереди', () => {
  const found = (...bases: string[]): string[] => {
    const extended = bases.map((name) => `./node_modules/@mttzzz/nuxt-stack/${name}`)
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ extends: extended }))
    const lint = Bun.spawnSync([process.execPath, 'lint', '--no-script', '-f', 'unix', 'program.ts'], { cwd: dir })
    return [...lint.stdout.toString().matchAll(/\[Error\/(?<rule>[^\]]+)\]/gu)]
      .map(({ groups }) => groups?.rule ?? '')
      .toSorted()
  }
  writeFileSync(
    join(dir, 'program.ts'),
    `export async function print(steps: Promise<string>[]): Promise<{ id: string }> {
  for (const step of steps) console.log(await step)
  return JSON.parse('{}') as { id: string }
}
`,
  )

  expect(found('oxlint.json')).toEqual([
    'eslint(no-await-in-loop)',
    'eslint(no-console)',
    'typescript(no-unsafe-type-assertion)',
  ])
  expect(found('oxlint.json', 'oxlint.program.json')).toEqual(['typescript(no-unsafe-type-assertion)'])
})

it.each(['ts', 'tsx'])('тест рядом с кодом: печать разрешена в x.test.%s, а в самом коде — нет', (extension) => {
  mkdirSync(join(dir, 'src'), { recursive: true })
  const names = [`src/view.${extension}`, `src/view.test.${extension}`]
  for (const name of names) writeFileSync(join(dir, name), "console.log('шаг')\nexport {}\n")
  writeFileSync(join(dir, '.oxlintrc.json'), files['.oxlintrc.json'] ?? '')
  const lint = Bun.spawnSync([process.execPath, 'lint', '--no-script', '-f', 'unix', ...names], { cwd: dir })

  expect(lint.stdout.toString().match(/^\S+(?=:\d+:\d+: .*no-console)/gmu)).toEqual([`src/view.${extension}`])
})

it('автоправка не прячет забытый await: он остаётся замечанием', () => {
  const file = join(dir, 'test/forgotten.test.ts')
  const text = `const saved = async (): Promise<number> => 1

saved()
`
  writeFileSync(file, text)
  writeFileSync(join(dir, '.oxlintrc.json'), files['.oxlintrc.json'] ?? '')
  const { scripts }: { scripts: Record<string, string> } = JSON.parse(GREEN['package.json'] ?? '')
  const [, ...fix] = scripts['lint:fix']?.split(' ') ?? []
  const { stdout } = Bun.spawnSync([process.execPath, ...fix], { cwd: dir })

  expect(readFileSync(file, 'utf8')).toBe(text)
  expect(stdout.toString()).toMatch(/forgotten\.test\.ts:3:1: .+no-floating-promises/u)
})
