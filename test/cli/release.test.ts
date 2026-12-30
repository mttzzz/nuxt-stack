import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Change, compare, type CompareResult } from '../../src/cli/compare.ts'
import { checkLive, type LiveResult } from '../../src/cli/live.ts'
import { ask, timing } from '../../src/cli/site.ts'
import { removeFixture } from '../sentry/helpers/app.ts'
import { type FakeSentry, startFakeSentry } from '../sentry/helpers/fake-sentry.ts'
import { buildSite, type Passing, requestsIn, runCommand, type Site, type Spoil, startSite } from './helpers/site.ts'

/* The production site and the new build are two real builds of one portal, made in different directories.
   Everything that must differ between them does: the package version and the path to it, the build number,
   the release, the time. The other differences and breakages are introduced by the gateway in front of the
   server. */

setDefaultTimeout(120_000)

const COMMIT = 'c0ffee'.repeat(7).slice(0, 40)
/* What the rollout sets for the pod and is visible in the page. */
const DEPLOYED = { NUXT_PUBLIC_REGION: 'by' }
/* A production pod: Sentry works in it. */
const IN_CLUSTER = {
  ...DEPLOYED,
  SENTRY_DISABLED: undefined,
  HOSTSTACK_DB_BASE: undefined,
  KUBERNETES_SERVICE_HOST: '10.0.0.1',
}

let sentry: FakeSentry
/** The directory of a project with a fresh build: commands are called from it. */
let project: string
let deployed: string
let live: Site
let next: Site

beforeAll(async () => {
  sentry = startFakeSentry()
  /* The command reads the config of the project here too. */
  process.env.FIXTURE_DSN = sentry.dsn
  const env = { FIXTURE_DSN: sentry.dsn, SENTRY_AUTH_TOKEN: 'sntrys_test', SENTRY_URL: sentry.url }
  deployed = await buildSite('3.0.1', { ...env, SENTRY_RELEASE: COMMIT })
  project = await buildSite('3.2.0', env)
  ;[live, next] = await Promise.all([startSite(deployed, IN_CLUSTER), startSite(project, DEPLOYED)])
}, 900_000)
afterAll(async () => {
  delete process.env.FIXTURE_DSN
  await Promise.all([live?.stop(), next?.stop(), sentry?.stop()])
  await Promise.all([deployed, project].filter((dir) => dir !== undefined).map(removeFixture))
})
beforeEach(() => {
  for (const site of [live, next]) site.spoil = undefined
})

const publicOf = (dir: string): string => join(dir, '.output/public')
const filesOf = (dir: string): string[] =>
  readdirSync(publicOf(dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(?:br|gz)$/u.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name).slice(publicOf(dir).length))

const rewrite = (answer: Passing, change: (text: string) => string): void => {
  answer.body = Buffer.from(change(answer.body.toString()))
}

/** A site without scripts and without deploy guard, as seen from outside: only the manifest names its build. */
const unnamed: Spoil = (_path, answer) => {
  answer.headers.delete('x-app-build-id')
  if (answer.headers.get('content-type')?.startsWith('text/html') === true) {
    rewrite(answer, (text) => text.replaceAll(/\bbuildId:"[^"]+",/gu, ''))
  }
}

/** Aborts the command once it has reached the production site; `during` is what to check while it waits for the site's response. */
async function interrupt(
  start: (signal: AbortSignal) => Promise<{ code: number }>,
  during: () => Promise<void> = async () => undefined,
): Promise<number> {
  const asked = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  live.spoil = () => {
    asked.resolve()
    return held.promise
  }
  const interruption = new AbortController()
  const interrupted = start(interruption.signal)
  await asked.promise
  await during()
  interruption.abort()
  const { code } = await interrupted
  held.resolve()
  return code
}

describe('compare: сборка из .output', () => {
  /* The command is called from a pod, with the production environment. The portal redirects from a foreign
     address to its own, and reads the previous chunks from a bucket that cannot be reached from here. */
  const run = (
    env: Record<string, string> = { FIXTURE_ORIGIN: live.url, FIXTURE_FLAWS: 'canonical' },
    signal?: AbortSignal,
  ) =>
    runCommand(
      project,
      ['compare', live.url],
      { ...IN_CLUSTER, NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM: 'http://127.0.0.1:1', ...env },
      signal,
    )
  const RESULT = '.tmp/compare/result.json'
  const result = (): CompareResult => JSON.parse(readFileSync(join(project, RESULT), 'utf8'))
  const serverLog = (): string => readFileSync(join(project, '.tmp/compare/server.log'), 'utf8')
  const askBuild = (): Promise<Response> => {
    const port = /Listening on \S+:(?<port>\d+)/u.exec(serverLog())?.groups?.port
    expect(port).toBeString()
    return fetch(`http://127.0.0.1:${port!}`, { redirect: 'manual' })
  }
  /** A killed process takes a moment to go, and until then its port cuts the connection off instead of refusing it. */
  async function buildIsGone(): Promise<void> {
    const said = async (): Promise<string> => askBuild().then(({ status }) => String(status), String)
    for (let attempt = 0; attempt < 40 && !(await said()).includes('Unable to connect'); attempt += 1)
      await Bun.sleep(50)
    expect(await said()).toContain('Unable to connect')
  }

  test('другие версия пакета, выпуск и номер сборки — код 0: посетитель получит то же самое', async () => {
    const { code, output } = await run()
    const found = result()

    expect({ code, output }).toEqual({ code: 0, output: expect.stringContaining('посетитель получит то же самое') })
    expect(found).toMatchObject({
      verdict: 'same',
      changes: [],
      live: { address: live.url, release: COMMIT, stack: '3.0.1' },
      next: { address: '.output', stack: '3.2.0' },
      versions: ['3.1.0', '3.2.0'],
    })
    expect(found.live?.build).toMatch(/^[\da-f-]{36}$/u)
    expect(found.live?.build).not.toBe(found.next?.build)
    /* Every build file has been compared, but its compressed copies have not: they are not among the site's addresses either. */
    expect(found.pages).toBe(12)
    expect(found.files).toBeGreaterThanOrEqual(filesOf(project).filter((path) => !path.endsWith('.html')).length)
  })

  test('обе стороны только читают, настоящих ручек среди прочитанного нет, а событий в Sentry не прибавилось', async () => {
    sentry.takeEvents()
    const asked = requestsIn((await live.journalOf(run)) + serverLog())
    await fetch(`${live.url}/api/flush`, { method: 'POST' })

    expect(asked.length).toBeGreaterThan(20)
    expect(asked.filter((line) => !line.startsWith('GET '))).toEqual([])
    expect([...new Set(asked.filter((line) => line.includes('/api/')))]).toEqual(['GET /api/no-such-handler'])
    expect(sentry.takeEvents()).toEqual([])
  })

  test('сервер сборки задач из очереди не берёт и уходит вместе с командой', async () => {
    await run()

    expect(serverLog()).not.toContain('[jobs]')
    await buildIsGone()
  })

  test('команду прервали — сервер сборки уходит с ней, а прежнего итога для робота нет', async () => {
    await run()
    expect(existsSync(join(project, RESULT))).toBe(true)
    const code = await interrupt(
      (signal) => run(undefined, signal),
      async () => {
        expect((await askBuild()).status).toBe(301)
      },
    )

    expect(code).toBe(2)
    expect(existsSync(join(project, RESULT))).toBe(false)
    await buildIsGone()
  })

  test('своего окружения у команды нет — его даёт стенд проекта, а порт стенда и ключи из `.env` остаются за ними', async () => {
    const stand = Bun.serve({ port: 0, fetch: () => new Response('стенд работает') })
    writeFileSync(join(project, '.env'), 'FIXTURE_KEY=real\n')
    mkdirSync(join(project, 'test'), { recursive: true })
    writeFileSync(
      join(project, 'test/stack.ts'),
      `import { defineTestStack } from '@mttzzz/nuxt-stack/test/stack'
export default defineTestStack({ port: ${String(stand.port)}, dbBase: 'site', migrate: ['true'], env: () => ({ FIXTURE_ORIGIN: '${live.url}' }) })`,
    )
    /* The test stand was in the project before the build too. */
    utimesSync(join(project, 'test/stack.ts'), 0, 0)
    const { code, output } = await run({})
    for (const path of ['test', '.env']) rmSync(join(project, path), { recursive: true })
    await stand.stop(true)

    expect({ code, output }).toEqual({ code: 0, output: expect.stringContaining('посетитель получит то же самое') })
    expect(serverLog()).not.toContain('[key]')
  })

  test('сервер не поднялся — код 2 и конец его журнала, а Sentry о его падении не узнаёт', async () => {
    sentry.takeEvents()
    const { code, output } = await run({})

    expect({ code, output }).toEqual({ code: 2, output: expect.stringContaining('не задан FIXTURE_ORIGIN') })
    expect(result()).toMatchObject({ verdict: 'unknown', problem: expect.stringContaining('.output'), changes: [] })
    expect(sentry.takeEvents()).toEqual([])
  })

  test('сборки нет или исходники новее её — свой код и команда, которой собрать', async () => {
    const source = join(project, 'app/app.vue')
    const { atime, mtime } = statSync(source)
    utimesSync(source, new Date(), new Date())
    const outdated = await run()
    const { verdict } = result()
    const named = await runCommand(project, ['compare', live.url, '--with', '.output'], {
      ...DEPLOYED,
      FIXTURE_ORIGIN: live.url,
    })
    utimesSync(source, atime, mtime)
    /* The mark the stand leaves in its own build. */
    const mark = join(project, '.output/.test-stack')
    writeFileSync(mark, '')
    const stand = await run()
    rmSync(mark)
    const empty = await runCommand(tmpdir(), ['compare', live.url])

    expect(outdated).toEqual({
      code: 3,
      output: expect.stringMatching(/исходники новее сборки.*: bun run build/u),
    })
    expect(verdict).toBe('unbuilt')
    /* The named directory can be anyone's: the project sources are no yardstick for it. */
    expect(named.code).toBe(0)
    expect(stand).toEqual({ code: 3, output: expect.stringMatching(/сборка тестового стенда.*bun run build/u) })
    expect(empty).toEqual({ code: 3, output: expect.stringMatching(/сервера нет.*bun run build/u) })
  })

  test('есть отличия — код 1, слова и тот же список для робота', async () => {
    const listed = encodeURI('/список №1 #2 (100%).pdf').replace('#', '%23')
    live.spoil = (path, answer) => {
      answer.headers.delete('x-robots-tag')
      if (path === listed) answer.body = Buffer.from('%PDF-1.4 old')
      /* The page has been ready since the build, yet the site says nothing about it. */
      if (path === '/terms') rewrite(answer, (text) => text.replace('Условия', 'Условие'))
    }
    const { code, output } = await run()
    const { verdict, changes } = result()

    expect({ code, output }).toEqual({
      code: 1,
      output: expect.stringContaining('x-robots-tag: нет → noindex, nofollow'),
    })
    expect({ verdict, changes }).toEqual({
      verdict: 'changed',
      changes: [
        {
          kind: 'header',
          text: 'x-robots-tag: нет → noindex, nofollow',
          paths: expect.arrayContaining(['/', '/logo.svg']),
        },
        { kind: 'file-changed', text: 'другое содержимое', paths: [listed] },
        { kind: 'page', text: expect.stringMatching(/Условие.*→.*Условия/u), paths: ['/terms'] },
      ],
    })
  })
})

describe('compare: каждое отличие названо, и лишних нет', () => {
  /* Both sides are already up, so files here are found only through links. */
  const changes = async (): Promise<Change[]> => (await compare(project, [live.url, '--with', next.url])).changes

  test('шлюз со своими заголовками и сжатием — не отличие', async () => {
    expect(await changes()).toEqual([])
  })

  test('a site that names its build only in the manifest gets no false difference', async () => {
    live.spoil = unnamed
    next.spoil = unnamed
    const found = await compare(project, [live.url, '--with', next.url])

    expect({ verdict: found.verdict, changes: found.changes }).toEqual({ verdict: 'same', changes: [] })
    expect(found.live?.build).toMatch(/^[\da-f-]{36}$/u)
    expect(found.live?.build).not.toBe(found.next?.build)
  })

  test('код ответа', async () => {
    live.spoil = (path, answer) => {
      if (path === '/auth/signin') answer.status = 404
    }
    expect(await changes()).toEqual([{ kind: 'status', text: 'код 404 → 200', paths: ['/auth/signin'] }])
  })

  test.each(['/robots.txt', '/sitemap.xml'])('буква в странице, о которой говорит только %s', async (source) => {
    const silence = (path: string, answer: Passing): void => {
      if (['/robots.txt', '/sitemap.xml'].includes(path) && path !== source) answer.body = Buffer.from('')
    }
    next.spoil = silence
    live.spoil = (path, answer) => {
      silence(path, answer)
      if (path === '/about') rewrite(answer, (text) => text.replace('О портале', 'О портали'))
    }
    expect(await changes()).toEqual([
      { kind: 'page', text: expect.stringMatching(/О портали.*→.*О портале/u), paths: ['/about'] },
    ])
  })

  test('a former address leads elsewhere, and nothing but the route rules knows of it', async () => {
    next.spoil = (path, answer) => {
      if (path === '/about-us' || path.startsWith('/former/')) answer.headers.set('location', '/')
    }
    expect(await changes()).toEqual([
      { kind: 'header', text: 'location: /about → /', paths: ['/about-us'] },
      { kind: 'header', text: 'location: /terms → /', paths: ['/former/check'] },
    ])
  })

  test('страница, которую назвали в команде', async () => {
    live.spoil = (path, answer) => {
      if (path === '/orders/7') answer.status = 404
    }
    const { changes: found } = await compare(project, [live.url, '--with', next.url, '/orders/7'])
    expect(found).toEqual([{ kind: 'status', text: 'код 404 → 200', paths: ['/orders/7'] }])
  })

  test('манифест сборки: имя у него своё у каждой, поэтому он другой, а не переписанный', async () => {
    live.spoil = (path, answer) => {
      if (path.startsWith('/_nuxt/builds/meta/')) rewrite(answer, (text) => text.replace('"id"', '"was":1,"id"'))
    }
    expect(await changes()).toEqual([
      { kind: 'file-changed', text: expect.stringContaining('"was":1'), paths: ['/_nuxt/builds/meta/<сборка>.json'] },
    ])
  })

  test('порядок стилей, а рядом буква', async () => {
    live.spoil = (path, answer) => {
      if (path !== '/about') return
      rewrite(answer, (html) => {
        const [first = '', second = ''] = html.match(/<link rel="stylesheet"[^>]*>|<style>.*?<\/style>/gsu) ?? []
        return html
          .replace(first, '\0')
          .replace(second, () => first)
          .replace('\0', () => second)
          .replace('О портале', 'О портали')
      })
    }
    expect(await changes()).toEqual([
      { kind: 'styles', text: expect.stringMatching(/^порядок стилей: .+\.css.+ → .+\.css.+$/u), paths: ['/about'] },
      { kind: 'page', text: expect.stringMatching(/О портали.*→.*О портале/u), paths: ['/about'] },
    ])
  })

  test('the code of a script of the package is a kind of its own, and each place of a page is named', async () => {
    live.spoil = (path, answer) => {
      if (path !== '/about') return
      rewrite(answer, (html) =>
        html
          .replace('<script data-nuxt-stack="sentry-early-beacon">', '$&/* former */')
          .replace('О портале', 'О портали')
          .replace('</body>', '<i>хвост</i></body>'),
      )
    }
    expect(await changes()).toEqual([
      {
        kind: 'script',
        text: expect.stringMatching(/^скрипт пакета sentry-early-beacon: .*former/u),
        paths: ['/about'],
      },
      { kind: 'page', text: expect.stringMatching(/О портали.*→.*О портале/u), paths: ['/about'] },
      { kind: 'page', text: expect.stringMatching(/<i>хвост.*→ «/u), paths: ['/about'] },
    ])
  })

  test('marks of Vue are no difference, words beside them are', async () => {
    const marked = (mark: string, word: string) => `<b data-v-${mark} class="x">${word}</b>`
    for (const [side, mark, tail] of [
      [live, '63d6945c', ''],
      [next, '67d5e40d', ' <!---->'],
    ] as const) {
      side.spoil = (path, answer) => {
        if (path !== '/about') return
        const words = `${marked(mark, 'Слово')}${tail}${marked(mark, mark)}`
        rewrite(answer, (html) => html.replace('</body>', `${words}</body>`))
      }
    }
    expect(await changes()).toEqual([
      { kind: 'page', text: expect.stringMatching(/>63d6945c.*→.*>67d5e40d/u), paths: ['/about'] },
    ])
  })

  test('a tag the pod writes by its own environment is no difference once the project has marked it', async () => {
    const written = (path: string, tags: string): Spoil => {
      return (asked, answer) => {
        if (asked === path) rewrite(answer, (html) => html.replace('</head>', `${tags}</head>`))
      }
    }
    live.spoil = written(
      '/about',
      '\n<meta name="my-live" content="/live" data-runtime><meta data-runtime="" name="b">',
    )
    expect(await changes()).toEqual([])

    /* Neither another tag beside it, nor a mark that only looks like it. */
    live.spoil = written('/about', '<meta name="a" content="data-runtime"><meta name="b" data-runtimes>')
    expect(await changes()).toEqual([{ kind: 'page', text: expect.stringContaining('name="a"'), paths: ['/about'] }])
  })

  test('files to fetch ahead are a kind of their own, a link to anything else is the page', async () => {
    live.spoil = (path, answer) => {
      if (path !== '/about') return
      const ahead = '<link rel="prefetch" as="script" crossorigin href="/_nuxt/former.js">'
      rewrite(answer, (html) => html.replace('</head>', `${ahead}<link rel="preload" href="/other.svg"></head>`))
    }
    const found = (await changes()).filter(({ kind }) => kind === 'ahead' || kind === 'page')
    expect(found).toEqual([
      {
        kind: 'ahead',
        text: expect.stringMatching(/^файлов сборки, которые браузер берёт заранее: \d+ → \d+$/u),
        paths: ['/about'],
      },
      { kind: 'page', text: 'текст: «<link rel="preload" href="/other.svg">» → «»', paths: ['/about'] },
    ])
  })

  test('a script of the package that is not there any more is a difference of the page', async () => {
    live.spoil = (path, answer) => {
      if (path === '/about')
        rewrite(answer, (html) => html.replace(/<script data-nuxt-stack="sentry-early-beacon">.*?<\/script>/su, ''))
    }
    expect(await changes()).toEqual([
      { kind: 'page', text: expect.stringContaining('data-nuxt-stack="sentry-early-beacon"'), paths: ['/about'] },
    ])
  })

  test('файл сборки под новым именем', async () => {
    const html = await (await fetch(next.url)).text()
    const entry = /<script type="module" src="(?<path>[^"]+)"/u.exec(html)?.groups?.path ?? ''
    const file = await fetch(live.url + entry)
    const former = { status: 200, headers: new Headers(file.headers), body: Buffer.from(await file.arrayBuffer()) }
    live.spoil = (path, answer) => {
      if (path === entry) answer.status = 404
      if (path === '/_nuxt/former.js') Object.assign(answer, former)
      if (answer.headers.get('content-type')?.startsWith('text/html') === true) {
        rewrite(answer, (text) => text.replaceAll(entry, '/_nuxt/former.js'))
      }
    }
    const files = [
      { kind: 'file-new', text: 'новый файл', paths: [entry] },
      { kind: 'file-gone', text: 'файла больше нет', paths: ['/_nuxt/former.js'] },
    ]
    /* The pages that name it are not reported: every change behind the sign-in renames the entry. */
    const found = await changes()
    expect(found).toHaveLength(2)
    expect(found).toEqual(expect.arrayContaining(files))

    /* A page that has lost the tag itself is. */
    next.spoil = (path, answer) => {
      if (path === '/about')
        rewrite(answer, (text) => text.replace(/<script type="module" src="[^"]+"[^>]*><\/script>/u, ''))
    }
    const lost = await changes()
    expect(lost).toHaveLength(3)
    expect(lost).toContainEqual({ kind: 'page', text: expect.stringContaining('/_nuxt/[файл].js'), paths: ['/about'] })
  })

  test('под прежним именем другое содержимое — своя строка: такой файл браузер не переспросит', async () => {
    const script = filesOf(project).find((path) => path.endsWith('.js'))!
    live.spoil = (path, answer) => {
      if (path === script) answer.body = Buffer.concat([answer.body, Buffer.from('\n')])
    }
    expect(await changes()).toEqual([
      { kind: 'file-overwritten', text: expect.stringMatching(/^под прежним именем/u), paths: [script] },
    ])
  })

  test('Sentry maps uploaded inside the build or after it: the last line of a script is no difference, its code is', async () => {
    const LAST_LINE = /\n\/\/# debugId=[\da-f-]{36}$/u
    const ID = '948948d4-c1a6-4dd6-b4ff-42039cac8a00'
    live.spoil = (path, answer) => {
      if (path.endsWith('.js') && answer.status === 200) rewrite(answer, (text) => text.replace(LAST_LINE, ''))
    }
    next.spoil = (path, answer) => {
      if (path.endsWith('.js') && answer.status === 200)
        rewrite(answer, (text) => `${text.replace(LAST_LINE, '')}\n//# debugId=${ID}`)
    }
    expect(await changes()).toEqual([])

    const script = filesOf(project).find((path) => path.endsWith('.js'))!
    next.spoil = (path, answer) => {
      if (path === script) rewrite(answer, (text) => `"${ID}";${text}`)
    }
    expect(await changes()).toEqual([{ kind: 'file-overwritten', text: expect.any(String), paths: [script] }])
  })

  test('a build file from the bucket of old chunks names no charset: no difference, another type is', async () => {
    const script = filesOf(project).find((path) => path.startsWith('/_nuxt/') && path.endsWith('.js'))!
    let type = 'text/javascript'
    live.spoil = (path, answer) => {
      if (path === script) answer.headers.set('content-type', type)
    }
    next.spoil = (path, answer) => {
      if (path === script) answer.headers.set('content-type', 'text/javascript; charset=utf-8')
    }
    expect(await changes()).toEqual([])

    type = 'text/plain'
    expect(await changes()).toEqual([
      { kind: 'header', text: expect.stringContaining('content-type: text/plain'), paths: [script] },
    ])
    /* A page has nobody to inherit the charset from. */
    live.spoil = (path, answer) => {
      if (path === '/about') answer.headers.set('content-type', 'text/html')
    }
    expect(await changes()).toEqual([
      { kind: 'header', text: expect.stringContaining('content-type: text/html'), paths: ['/about'] },
    ])
  })

  test('файл из public стал другим', async () => {
    live.spoil = (path, answer) => {
      if (path === '/price.pdf') answer.body = Buffer.from('%PDF-1.4 old')
      if (path === '/logo.svg') rewrite(answer, (text) => text.replaceAll('8', '9'))
    }
    expect(await changes()).toEqual([
      { kind: 'file-changed', text: 'другое содержимое', paths: ['/price.pdf'] },
      { kind: 'file-changed', text: expect.stringMatching(/^другое содержимое: .*9.*→.*8/u), paths: ['/logo.svg'] },
    ])
  })

  test('файл есть только с одной стороны; страница вместо него — тоже «нет»', async () => {
    live.spoil = (path, answer) => {
      if (path === '/price.pdf') answer.status = 404
    }
    next.spoil = (path, answer) => {
      if (path === '/logo.svg') answer.headers.set('content-type', 'text/html;charset=utf-8')
    }
    expect(await changes()).toEqual([
      { kind: 'file-new', text: 'новый файл', paths: ['/price.pdf'] },
      { kind: 'file-gone', text: 'файла больше нет', paths: ['/logo.svg'] },
    ])
  })

  test('адрес CDN задаёт выкатка, а не сборка: он — не отличие', async () => {
    const cdn = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 404 }) })
    const site = await startSite(deployed, { ...DEPLOYED, NUXT_APP_CDN_URL: cdn.url.href })
    const html = await (await fetch(site.url)).text()
    const { verdict, changes: found } = await compare(project, [site.url, '--with', next.url])
    await Promise.all([site.stop(), cdn.stop(true)])

    expect(html).toContain(`src="${cdn.url.href}_nuxt/`)
    expect({ verdict, found }).toEqual({ verdict: 'same', found: [] })
  })
})

test('главная уводит на другую страницу — о сборке говорит та, и за чужой адрес команда не ходит', async () => {
  const moved: Spoil = (path, answer) => {
    if (path !== '/') return
    Object.assign(answer, { status: 302, body: Buffer.from('') })
    answer.headers.set('location', 'https://my-app.example.com/about')
  }
  live.spoil = moved
  next.spoil = moved
  const found = await compare(project, [live.url, '--with', next.url])

  expect(found).toMatchObject({ verdict: 'same', live: { stack: '3.0.1' }, next: { stack: '3.2.0' } })
})

test('с другим сайтом сверяют под его именем: с именем боевого шлюз отдал бы сам боевой', async () => {
  const near = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === 'IPv4' && !entry.internal)
  const stage = await startSite(project, { ...DEPLOYED, FIXTURE_FLAWS: 'canonical' }, near?.address)
  const { verdict, changes } = await compare(project, [live.url, '--with', stage.url])
  await stage.stop()

  expect(stage.url).not.toContain('127.0.0.1')
  expect({ verdict, changes }).toEqual({ verdict: 'same', changes: [] })
})

test('сайт принял запрос и молчит — отказ, а не вечное ожидание', async () => {
  const silent = Bun.serve({ port: 0, fetch: () => new Promise<never>(() => undefined) })
  const { answerMs } = timing
  timing.answerMs = 200
  try {
    await expect(ask(silent.url.href)).rejects.toThrow(`${silent.url.href} не отвечает`)
  } finally {
    timing.answerMs = answerMs
    await silent.stop(true)
  }
})

/* Bun, which plays the gateway in the other tests, writes these headers itself. Here every byte of the answer is ours. */
test('compare: what a connection adds to an answer is not a difference', async () => {
  const page = '<!DOCTYPE html><p>page</p>'
  const site = (head: string, body: string) =>
    Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data(socket) {
          socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/html\r\n${head}\r\n\r\n${body}`)
        },
      },
    })
  const gateway = site(
    'connection: keep-alive\r\nkeep-alive: timeout=5\r\naccept-ranges: bytes\r\ntransfer-encoding: chunked',
    `${page.length.toString(16)}\r\n${page}\r\n0\r\n\r\n`,
  )
  const plain = site(`content-length: ${String(page.length)}`, page)
  const { verdict, changes } = await compare(project, [
    `http://127.0.0.1:${String(gateway.port)}`,
    '--with',
    `http://127.0.0.1:${String(plain.port)}`,
  ])
  for (const server of [gateway, plain]) server.stop(true)

  expect({ verdict, changes }).toEqual({ verdict: 'same', changes: [] })
})

test('соединение оборвалось один раз — запрос повторяется', async () => {
  let connections = 0
  const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      data(socket) {
        connections += 1
        if (connections > 1) socket.write('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok')
        socket.end()
      },
    },
  })
  const { status, body } = await ask(`http://127.0.0.1:${String(server.port)}/`)
  server.stop(true)

  expect({ status, body: body.toString(), connections }).toEqual({ status: 200, body: 'ok', connections: 2 })
})

describe('compare: сверить не вышло — отказ, а не «то же самое»', () => {
  test('сборка запустилась, но порт не открыла', async () => {
    mkdirSync(join(project, 'stuck/server'), { recursive: true })
    writeFileSync(join(project, 'stuck/server/index.mjs'), "console.log('жду базу')\nsetInterval(() => {}, 60_000)\n")
    const { startMs } = timing
    timing.startMs = 1_000
    try {
      const error: unknown = await compare(project, [live.url, '--with', 'stuck']).catch((thrown: unknown) => thrown)
      expect(error).toMatchObject({
        message: expect.stringMatching(/^stuck: сервер не начал отвечать, журнал — \S+server\.log$/u),
        cause: 'жду базу',
      })
    } finally {
      timing.startMs = startMs
    }
  })

  test.each([
    ['сайт молчит', ['http://127.0.0.1:1', '--with', 'http://127.0.0.1:1'], 'не отвечает'],
    ['адрес без протокола', ['my-app.example.com'], 'нужен адрес сайта'],
    ['адрес с путём', ['https://my-app.example.com/about'], 'нужен адрес сайта'],
    ['адрес с портом и без протокола', ['my-app.example.com:443'], 'нужен адрес сайта'],
    ['путь без косой черты', ['http://127.0.0.1:1', 'about'], 'идут пути'],
    [
      'названной сборки нет',
      ['http://127.0.0.1:1', '--with', 'no-such-output'],
      'no-such-output: собранного сервера нет',
    ],
    ['опечатка в ключе', ['http://127.0.0.1:1', '--wiht', '.output'], '--wiht'],
  ])('%s', async (_name, args, problem) => {
    await expect(compare(project, args)).rejects.toThrow(problem)
  })

  test.each<[name: string, side: 'live' | 'next', problem: string, spoil: Spoil]>([
    [
      'боевой сайт отвечает сбоем',
      'live',
      '/robots.txt отвечает кодом 503',
      (path, answer) => {
        if (path === '/robots.txt') answer.status = 503
      },
    ],
    [
      'посреди выкатки отвечают две сборки',
      'live',
      'идёт выкатка',
      (path, { headers }) => {
        if (path === '/about') headers.set('x-app-build-id', 'other-build')
      },
    ],
    [
      'по адресу сайта нет',
      'live',
      'главная отвечает кодом 404',
      (_path, answer) => {
        answer.status = 404
      },
    ],
  ])('%s', async (_name, side, problem, spoil) => {
    const sites = { live, next }
    sites[side].spoil = spoil
    await expect(compare(project, [live.url, '--with', next.url])).rejects.toThrow(problem)
  })
})

describe('check:live', () => {
  const ARGS = ['--build', COMMIT.slice(0, 7), '--closed', '/api/orders', '--unknown-email', 'refuse']
  const check = (site = live, args = ARGS): Promise<LiveResult> => checkLive(project, [site.url, ...args])
  /** Rows that are not green: what and why. */
  const wrong = ({ checks }: LiveResult): Record<string, string> =>
    Object.fromEntries(checks.flatMap(({ name, state, detail }) => (state === 'ok' ? [] : [[name, detail]])))

  test('--build is matched against the manifest when nothing else names the build', async () => {
    const { id }: { id: string } = await (await fetch(`${live.url}/_nuxt/builds/latest.json`)).json()
    live.spoil = unnamed

    expect(wrong(await check(live, [...ARGS.slice(2), '--build', id.slice(0, 7)]))).toEqual({})
  })

  test('команду прервали — прежнего итога для робота нет', async () => {
    const result = join(project, '.tmp/check-live/result.json')
    await runCommand(project, ['check:live', live.url])
    expect(existsSync(result)).toBe(true)
    await interrupt((signal) => runCommand(project, ['check:live', live.url], {}, signal))

    expect(existsSync(result)).toBe(false)
  })

  test('файлы браузер берёт с CDN, а тот лежит: сломаны они и поиск прежних чанков, остальное проверено', async () => {
    const site = await startSite(deployed, { ...IN_CLUSTER, NUXT_APP_CDN_URL: 'http://127.0.0.1:1/' })
    const found = wrong(await check(site))
    await site.stop()

    const problem = expect.stringMatching(/^http:\/\/127\.0\.0\.1:1\/_nuxt\/.+ не отвечает/u)
    expect(found).toEqual({ 'входной файл': problem, чанк: problem, 'неизвестный чанк': 'код 502 вместо 404' })
  })

  test('из нескольких файлов сборки сломан один — строка о нём', async () => {
    const home = await (await fetch(live.url)).text()
    const entry = /<script type="module" src="(?<path>[^"]+)"/u.exec(home)?.groups?.path ?? ''
    /* The same pattern as in the check: it asks for the first five files the entry names. */
    const links = new Set((await (await fetch(live.url + entry)).text()).match(/(?<=["'`])\.\/[\w-]+\.js(?=["'`])/gu))
    const [, second = ''] = links
    live.spoil = (path, answer) => {
      if (path === `/_nuxt/${second.slice(2)}`) answer.status = 404
    }

    expect(wrong(await check())).toEqual({ чанк: 'код 404' })
  })

  test('a site without the browser Sentry does not name its commit: said in words, not taken for a broken rollout', async () => {
    const quiet = join(project, 'quiet')
    mkdirSync(quiet)
    writeFileSync(join(quiet, 'nuxt.config.ts'), 'export default defineNuxtConfig({ stack: { sentry: false } })')
    writeFileSync(join(quiet, 'package.json'), '{}')
    live.spoil = (path, answer) => {
      if (path === '/') rewrite(answer, (text) => text.replaceAll(/(?<=\bsentry:\{[^}]*)\brelease:"[^"]*"/gu, ''))
    }
    const buildCheck = async (build: string) =>
      (await checkLive(quiet, [live.url, '--build', build])).checks.find(({ name }) => name === 'сборка')

    expect(await buildCheck(COMMIT.slice(0, 7))).toMatchObject({
      state: 'skipped',
      detail: expect.stringMatching(/^сайт без браузерного Sentry своего коммита не называет; отвечает [\da-f-]{36}$/u),
    })
    expect(await buildCheck(crypto.randomUUID())).toMatchObject({ state: 'failed' })
  })

  test('чего в проекте нет, о том сказано словами, а сайт цел', async () => {
    const lean = join(project, 'lean')
    mkdirSync(lean)
    writeFileSync(
      join(lean, 'nuxt.config.ts'),
      'export default defineNuxtConfig({ features: { noScripts: true }, stack: { sentry: false, headers: false } })',
    )
    writeFileSync(join(lean, 'package.json'), '{}')
    const found = await checkLive(lean, [live.url])

    expect(found.verdict).toBe('passed')
    expect(found.checks.filter(({ state }) => state === 'skipped').map(({ name }) => name)).toEqual([
      'входной файл',
      'чанк',
      'закрытая ручка',
      'закрытое у Better Auth',
      'форма входа',
      'pictures',
      'туннель Sentry',
      'защитные заголовки',
      'поисковики',
      'сборка',
    ])
  })

  test('живой сайт: код 0, строка на проверку и ни одной пропущенной', async () => {
    const { code, output } = await runCommand(project, ['check:live', live.url, ...ARGS])
    const found: LiveResult = JSON.parse(readFileSync(join(project, '.tmp/check-live/result.json'), 'utf8'))

    expect({ code, output }).toEqual({
      code: 0,
      output: expect.stringMatching(/проверок 13, сломано 0, пропущено 0, за [\d.]+ с/u),
    })
    expect(output.match(/^✓ .+: .+$/gmu)).toHaveLength(13)
    expect(found).toMatchObject({ verdict: 'passed', live: { address: live.url, release: COMMIT, stack: '3.0.1' } })
    expect(wrong(found)).toEqual({})
  })

  test('запросов — горсть: письмо и запись невозможны, событий в Sentry нет', async () => {
    sentry.takeEvents()
    const journal = await live.journalOf(check)
    await fetch(`${live.url}/api/flush`, { method: 'POST' })
    const asked = requestsIn(journal)
    const envelope = expect.stringMatching(/^POST \/api\/sentry-tunnel ".*client_report.*discarded_events.*\[\]/u)

    expect(asked.filter((line) => !/^GET \/_nuxt\/[\w-]+\.js$/u.test(line))).toEqual([
      'GET /',
      'GET /',
      'GET /about',
      'GET /about',
      'GET /api/auth/admin/get-user',
      'GET /api/auth/admin/list-users',
      'GET /api/auth/list-sessions',
      'GET /api/health/ready',
      'GET /api/orders',
      'GET /logo.svg',
      `POST /api/auth/email-otp/send-verification-otp ${JSON.stringify('{"email":"check","type":"sign-in"}')}`,
      envelope,
    ])
    expect(journal).not.toContain('[letter]')
    expect(journal).not.toContain('[write]')
    expect(sentry.takeEvents()).toEqual([])
  })

  test('регистрация открыта — письмо всё равно не уходит', async () => {
    const site = await startSite(deployed, { ...IN_CLUSTER, FIXTURE_FLAWS: 'open-sign-up' })
    const journal = await site.journalOf(async () => {
      expect(wrong(await check(site, [...ARGS.slice(0, 4), '--unknown-email', 'allow']))).toEqual({})
    })
    /* The journal would have seen an email. */
    const letter = await site.journalOf(() =>
      fetch(`${site.url}/api/auth/email-otp/send-verification-otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'anna@example.com', type: 'sign-in' }),
      }),
    )
    const refused = wrong(await check(site))
    await site.stop()

    expect(journal).not.toMatch(/\[(?:letter|write)\]/u)
    expect(letter).toContain('[letter] anna@example.com')
    expect(letter).toContain('[write] verification')
    /* The project refuses strangers, but the site is silent about them. */
    expect(refused).toEqual({ 'форма входа': expect.stringContaining('ждали 403 EMAIL_NOT_ALLOWED, пришло 400') })
  })

  test('a portal with passwords: its own endpoint is asked, and no way is taken for the other', async () => {
    const site = await startSite(deployed, { ...IN_CLUSTER, FIXTURE_FLAWS: 'password' })
    const byPassword = ['--build', COMMIT.slice(0, 7), '--closed', '/api/orders', '--sign-in', 'password']
    expect(wrong(await check(site, byPassword))).toEqual({})
    await site.stop()
    expect(wrong(await check(live, byPassword))).toEqual({ 'форма входа': expect.stringContaining('пришло 404') })
  })

  test('в портале забыли и сломали всё сразу — краснеет каждая строка, и только она', async () => {
    const site = await startSite(deployed, {
      FIXTURE_FLAWS: 'no-database no-portal',
      FIXTURE_ORIGIN: 'https://former.example.com',
    })
    const found = await check(site, ['--build', 'abcdef0', '--closed', '/api/prices'])
    await site.stop()

    expect(found.verdict).toBe('failed')
    expect(wrong(found)).toEqual({
      готовность: expect.stringMatching(/^503 .*starting/u),
      'закрытая ручка': expect.stringMatching(/^\/api\/prices: гость получил 200/u),
      'закрытое у Better Auth': 'отвечают снаружи: /list-sessions',
      'форма входа': expect.stringContaining('INVALID_ORIGIN'),
      'туннель Sentry': 'серверный Sentry выключен',
      сборка: expect.stringMatching(/^ждали abcdef0, отвечает .+, выпуск c0ffee/u),
    })
  })

  const isScript = (path: string): boolean => /^\/_nuxt\/[\w-]+\.js$/u.test(path) && !path.includes('/check-')
  const isUnknown = (path: string): boolean => path.startsWith('/_nuxt/check-')
  test.each<[name: string, spoil: Spoil, expected: Record<string, string>]>([
    [
      'главная отвечает сбоем',
      (path, answer) => {
        if (path === '/') Object.assign(answer, { status: 502, body: Buffer.from('upstream') })
      },
      {
        главная: '502 upstream',
        'входной файл': 'в странице его нет',
        чанк: 'узнать не из чего',
        сборка: expect.stringMatching(/^ждали c0ffeec, отвечает [\da-f-]{36}$/u),
      },
    ],
    [
      'пробы готовности у сайта нет, есть обычная',
      (path, answer) => {
        if (path === '/api/health/ready') answer.status = 404
        if (path === '/api/health') answer.status = 200
      },
      {},
    ],
    [
      'вместо пробы готовности — страница',
      (path, answer) => {
        if (path === '/api/health/ready') answer.body = Buffer.from('<!DOCTYPE html>')
      },
      { готовность: '200 <!DOCTYPE html>' },
    ],
    [
      'нет ни той, ни другой',
      (path, answer) => {
        if (path === '/api/health/ready') answer.status = 404
      },
      { готовность: expect.stringMatching(/^404 /u) },
    ],
    [
      'весь сайт — один мелкий файл: сжимать в нём нечего',
      (path, answer) => {
        if (isScript(path)) Object.assign(answer, { isCompressed: false, body: Buffer.from('export {}') })
      },
      { чанк: 'других файлов у сайта нет' },
    ],
    [
      'файлов сборки нет',
      (path, answer) => {
        if (isScript(path)) answer.status = 404
      },
      { 'входной файл': 'код 404', чанк: 'код 404' },
    ],
    [
      'файлы без сжатия',
      (path, answer) => {
        if (isScript(path)) answer.isCompressed = false
      },
      { 'входной файл': expect.stringContaining('без сжатия'), чанк: expect.stringContaining('без сжатия') },
    ],
    [
      'файлы без кеша на год',
      (path, { headers }) => {
        if (isScript(path)) headers.set('cache-control', 'public, max-age=3600')
      },
      { 'входной файл': 'кеш не на год: public, max-age=3600', чанк: 'кеш не на год: public, max-age=3600' },
    ],
    [
      'вместо пропавшего файла — страница',
      (path, answer) => {
        if (isUnknown(path)) answer.status = 200
      },
      { 'неизвестный чанк': 'код 200 вместо 404' },
    ],
    [
      '404 с годом кеша',
      (path, { headers }) => {
        if (isUnknown(path)) headers.set('cache-control', 'public, max-age=31536000, immutable')
      },
      { 'неизвестный чанк': '404 закеширован: public, max-age=31536000, immutable' },
    ],
    [
      'Sentry не узнаёт ключ',
      (path, answer) => {
        if (path === '/api/sentry-tunnel') answer.body = Buffer.from('{"status":403}')
      },
      { 'туннель Sentry': 'Sentry отвечает кодом 403' },
    ],
    [
      'туннеля нет',
      (path, answer) => {
        if (path === '/api/sentry-tunnel') answer.status = 404
      },
      { 'туннель Sentry': expect.stringMatching(/^404 /u) },
    ],
    [
      'пропал защитный заголовок',
      (_path, { headers }) => headers.delete('strict-transport-security'),
      { 'защитные заголовки': 'нет strict-transport-security' },
    ],
    [
      'о фреймах не сказано ничего',
      (_path, { headers }) => headers.delete('content-security-policy'),
      { 'защитные заголовки': 'нет frame-ancestors' },
    ],
    [
      'во фрейм пускают всех',
      (_path, { headers }) => headers.set('content-security-policy', 'frame-ancestors *'),
      { 'защитные заголовки': expect.stringContaining('frame-ancestors *') },
    ],
    [
      'портал виден поисковикам',
      (_path, { headers }) => headers.delete('x-robots-tag'),
      { поисковики: '/ видна, а должна быть закрыта' },
    ],
    [
      'открытая страница закрыта от поисковиков',
      (_path, { headers }) => headers.set('x-robots-tag', 'noindex'),
      { поисковики: '/about закрыта, а должна быть видна' },
    ],
    [
      'отвечают две сборки',
      (path, { headers }) => {
        if (path === '/about') headers.set('x-app-build-id', 'other-build')
      },
      { сборка: expect.stringMatching(/^отвечают сразу 2: .*other-build/u) },
    ],
    [
      'a picture of a drawn page is not there, as on a CDN nobody put it on',
      (path, answer) => {
        if (path === '/logo.svg') answer.status = 403
      },
      { pictures: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/logo\.svg: 403, image\/svg\+xml$/u) },
    ],
    [
      'a page instead of a picture',
      (path, { headers }) => {
        if (path === '/logo.svg') headers.set('content-type', 'text/html')
      },
      { pictures: expect.stringMatching(/logo\.svg: 200, text\/html$/u) },
    ],
    [
      "somebody else's picture is not asked for, a broken icon of the tab is",
      (path, answer) => {
        if (path !== '/about') return
        const extra = '<img src="https://pictures.example.com/a.png"><link rel="apple-touch-icon" href="/none.png">'
        rewrite(answer, (text) => text.replace('</main>', `${extra}</main>`))
      },
      { pictures: expect.stringMatching(/^[^;]*\/none\.png: \d+, text\/html[^;]*(?:; ?charset=utf-8)?$/u) },
    ],
    [
      'предел запросов кода — не поломка',
      (path, answer) => {
        if (path.endsWith('/send-verification-otp')) answer.status = 429
      },
      { 'форма входа': '429: предел запросов, повторите позже' },
    ],
  ])('%s', async (_name, spoil, expected) => {
    live.spoil = spoil
    expect(wrong(await check())).toEqual(expected)
  })

  test('сломанный сайт — код 1, молчащий — код 2', async () => {
    live.spoil = (_path, { headers }) => headers.delete('x-robots-tag')
    const broken = await runCommand(project, ['check:live', live.url, ...ARGS])
    const silent = await runCommand(project, ['check:live', 'http://127.0.0.1:1', ...ARGS])

    expect(broken).toEqual({ code: 1, output: expect.stringContaining('✗ поисковики: / видна, а должна быть закрыта') })
    expect(silent).toEqual({
      code: 2,
      output: expect.stringContaining('проверить не вышло: http://127.0.0.1:1/ не отвечает'),
    })
  })

  test.each([
    ['короткий номер сборки', ['--build', 'c0ff'], 'хотя бы семь знаков'],
    ['ручка без косой черты', ['--closed', 'api/orders'], 'нужен путь'],
    ['неизвестный ответ незнакомцу', ['--unknown-email', 'reject'], 'refuse или allow'],
    ['an unknown way to sign in', ['--sign-in', 'magic'], 'code или password'],
    ['a word about strangers beside a password', ['--sign-in', 'password', '--unknown-email', 'allow'], 'by code'],
  ])('позвали не так: %s', async (_name, args, problem) => {
    await expect(check(live, args)).rejects.toThrow(problem)
  })

  test('позвали не из проекта', async () => {
    await expect(checkLive(tmpdir(), [live.url])).rejects.toThrow('из корня проекта')
  })
})
