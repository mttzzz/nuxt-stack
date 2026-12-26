import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cp, rename, rm, symlink, readlink } from 'node:fs/promises'
import { join } from 'node:path'

import { removeFixture } from '../sentry/helpers/app.ts'
import { installProject, type Run, run } from './project.ts'

/* A Nuxt project with `nuxt prepare` and a real `bun test` with the component preload in a separate process. */

setDefaultTimeout(120_000)

let dir: string

beforeAll(async () => {
  dir = await installProject('component', ['@happy-dom/global-registrator'])
  /* Project packages that are not in the repository. */
  await cp(join(dir, 'vendor'), join(dir, 'node_modules'), { recursive: true })
  const prepared = await run(dir, ['bun', '--bun', 'node_modules/nuxt/bin/nuxt.mjs', 'prepare'], {
    NUXT_TELEMETRY_DISABLED: '1',
  })
  if (prepared.code !== 0) throw new Error(prepared.output)
}, 180_000)

afterAll(() => removeFixture(dir))

const components = (files: string[], preload = 'preload'): Promise<Run> =>
  run(dir, [
    'bun',
    'test',
    '--isolate',
    '--preload',
    `./${preload}.ts`,
    ...files.map((file) => `./test/${file}.dom.ts`),
  ])

/** The project without one dependency: the link is removed for the duration of the run. */
async function without(name: string): Promise<Run> {
  const link = join(dir, 'node_modules', name)
  const target = await readlink(link)
  await rm(link)
  try {
    return await components(['nothing'])
  } finally {
    await symlink(target, link)
  }
}

describe('компоненты собираются так же, как в Nuxt', () => {
  test('случаи разбора импортов, компоненты проекта и рантайм Nuxt', async () => {
    const result = await components(['cases', 'components', 'runtime'])
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 22, failed: 0 })
  })

  /* Bun keeps the globals of a test file alive for as long as a native addon it has loaded: with 150 files it is gigabytes. */
  test('a file with components loads no native addon', async () => {
    const result = await components(['native'])
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 1 })
  })

  test('таймеры из app/compat Nuxt — настоящие глобалы', async () => {
    const result = await components(['timers'])
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 1 })
  })

  test('явный импорт из #components: свои и библиотечные', async () => {
    const result = await components(['explicit'])
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 4 })
  })

  test('страница входа пакета: рантайм из nuxt/app и ref библиотечного компонента', async () => {
    const result = await components(['sign-in'])
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 1 })
  })

  test('заглушки из файла проекта и названные каталоги для .ts', async () => {
    const result = await components(['stubs'], 'preload-stubs')
    expect(result.output).not.toContain('(fail)')
    expect(result).toMatchObject({ code: 0, passed: 4 })
  })
})

describe('неготовый прелоад называет причину', () => {
  test('vue, загруженный статическим import, — раньше DOM', async () => {
    const result = await components(['nothing'], 'preload-early-vue')
    expect(result.output).toContain('vue загружен раньше DOM')
    expect(result).toMatchObject({ code: 1, passed: 0 })
  })

  test('у проекта нет happy-dom', async () => {
    const name = '@happy-dom/global-registrator'
    const result = await without(name)
    expect(result.output).toContain(`нужен пакет «${name}» в самом проекте`)
    expect(result).toMatchObject({ code: 1, passed: 0 })
  })

  test('не было nuxt prepare', async () => {
    await rename(join(dir, '.nuxt'), join(dir, '.nuxt-away'))
    try {
      const result = await components(['nothing'])
      expect(result.output).toContain('сначала `nuxt prepare`')
      expect(result).toMatchObject({ code: 1, passed: 0 })
    } finally {
      await rename(join(dir, '.nuxt-away'), join(dir, '.nuxt'))
    }
  })
})
