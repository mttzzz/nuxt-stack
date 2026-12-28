import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'

import manifest from '../../package.json' with { type: 'json' }
import { installFixture, removeFixture } from '../sentry/helpers/app.ts'

/* A portal copies the examples of the docs as they are: each one is written into a project and type-checked there, so that none of them
   can rot. */
setDefaultTimeout(180_000)

const REPO = join(import.meta.dir, '../..')
const INSTALLED = new Set(['@sentry', 'nitro', 'nuxt', 'vue'])
const peers = [...new Set(Object.keys(manifest.peerDependencies).map((name) => name.split('/')[0]!))].filter(
  (name) => !INSTALLED.has(name),
)

const projects: string[] = []
afterAll(async () => {
  await Promise.all(projects.map((dir) => removeFixture(dir)))
})

const read = (path: string): Promise<string> => Bun.file(join(REPO, path)).text()

const blocksOf = (docs: string): { lang: string; code: string }[] =>
  Array.from(
    docs.matchAll(/^```(?<lang>ts|vue)\n(?<code>.*?)^```$/gmsu),
    ({ groups }) => groups as { lang: string; code: string },
  )

/* The files of a project that the examples of `docs/profile.md` make. A block nobody knows fails the test: a new example gets its
   place here. */
function filesOfProfile(docs: string): Record<string, string> {
  const files: Record<string, string> = {}
  let page = ''
  let devices = ''
  for (const { lang, code } of blocksOf(docs)) {
    const script = /<script setup lang="ts">\n(?<body>.*?)<\/script>/su.exec(code)?.groups!['body']
    if (script !== undefined) page = script
    /* A template alone and the config line: nothing to check against types. */
    else if (lang === 'vue' || code.startsWith('// nuxt.config.ts')) continue
    else if (code.includes('devicesRow(')) {
      if (devices !== '') throw new Error(`a second example of devices, one of the two would go unchecked:\n${code}`)
      devices = code
    } else if (code.startsWith('// server/')) {
      for (const file of code.split(/^(?=\/\/ server\/)/mu)) files[file.slice(3, file.indexOf('\n'))] = file
    } else if (code.includes('shallowRef(await')) files['app/docs/own-data.ts'] = `${code}export {}\n`
    else if (code.startsWith('save: async'))
      files['app/docs/password.ts'] = `import type { PasswordRow } from '@mttzzz/nuxt-stack/profile/types'
export const row: Pick<PasswordRow, 'save'> = {
${code}}
`
    else if (code.startsWith('confirm: {'))
      files['app/docs/address.ts'] = `import type { TextRow } from '@mttzzz/nuxt-stack/profile/types'
declare const refetch: () => Promise<unknown>
export const row: Pick<TextRow, 'confirm'> = {
${code}}
`
    else throw new Error(`an example of the docs that nothing checks:\n${code}`)
  }
  /* The devices are pasted into the page: what both declare would clash there. */
  files['app/docs/page.ts'] = `${page}\n${devices}export {}\n`
  return files
}

/* The pages of live data give each example as a whole file, named in its first line: the config of the project is one of them. */
function filesByName(docs: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const { code } of blocksOf(docs)) {
    const path = /^\/\/ (?<path>\S+\.ts)\n/u.exec(code)?.groups!['path']
    if (path === undefined) throw new Error(`an example of the docs without the name of its file:\n${code}`)
    if (path in files) throw new Error(`a second example of ${path}, one of the two would go unchecked:\n${code}`)
    files[path] = code
  }
  return files
}

/** Writes the files into the fixture and answers what the type check of each TypeScript project says: nothing when all is well. */
async function check(fixture: string, files: Record<string, string>, configs: readonly string[]): Promise<string> {
  const dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures', fixture),
    project: ['@types', 'typescript', ...peers],
  })
  projects.push(dir)
  await Promise.all(Object.entries(files).map(([path, text]) => Bun.write(join(dir, path), text)))

  async function run(...args: string[]): Promise<string> {
    const child = Bun.spawn(['bun', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([
      Bun.readableStreamToText(child.stdout),
      Bun.readableStreamToText(child.stderr),
      child.exited,
    ])
    return code === 0 ? '' : `code ${code}\n${stdout}${stderr}`
  }

  const said = [await run('--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare')]
  /* One heavy check at a time. */
  for (const config of configs) said.push(await run('check', '-p', config))
  return said.join('')
}

test('the examples of docs/profile.md type-check in a project', async () => {
  const files = filesOfProfile(await read('docs/profile.md'))
  expect(await check('docs', files, ['.nuxt/tsconfig.app.json', '.nuxt/tsconfig.server.json'])).toBe('')
})

test('the examples of docs/realtime.md and docs/realtime-gate.md type-check in a project', async () => {
  const pages = await Promise.all([read('docs/realtime.md'), read('docs/realtime-gate.md')])
  const files = filesByName(pages.join('\n'))
  const configs = ['app', 'server', 'shared', 'node'].map((name) => `.nuxt/tsconfig.${name}.json`)
  /* `scripts/` and `test/` are in none of Nuxt's. */
  expect(await check('realtime-docs', files, [...configs, 'tsconfig.scripts.json'])).toBe('')
})
