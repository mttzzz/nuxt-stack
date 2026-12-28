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

let dir: string | undefined
afterAll(async () => {
  if (dir) await removeFixture(dir)
})

/* The files of a project that the examples of one page of the docs make. A block nobody knows fails the test: a new example gets its
   place here. */
function filesOf(docs: string): Record<string, string> {
  const files: Record<string, string> = {}
  let page = ''
  let devices = ''
  for (const { groups } of docs.matchAll(/^```(?<lang>ts|vue)\n(?<code>.*?)^```$/gmsu)) {
    const { lang, code } = groups as { lang: string; code: string }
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

async function run(...args: string[]): Promise<string> {
  const child = Bun.spawn(['bun', ...args], { cwd: dir!, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return code === 0 ? '' : `code ${code}\n${stdout}${stderr}`
}

test('the examples of docs/profile.md type-check in a project', async () => {
  dir = await installFixture({
    fixture: join(import.meta.dir, 'fixtures/docs'),
    project: ['@types', 'typescript', ...peers],
  })
  const files = filesOf(await Bun.file(join(REPO, 'docs/profile.md')).text())
  await Promise.all(Object.entries(files).map(([path, text]) => Bun.write(join(dir!, path), text)))
  expect(await run('--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare')).toBe('')
  for (const name of ['app', 'server']) {
    expect(await run('check', '-p', `.nuxt/tsconfig.${name}.json`)).toBe('')
  }
})
