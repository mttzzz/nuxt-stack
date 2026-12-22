import { afterAll, afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { checkPins, compareVersions, issueBody, main } from '../../src/cli/deps-freshness.ts'
import { loadPins, type Sources } from '../../src/cli/pins.ts'

const SHA = 'a'.repeat(40)
const DIGEST = `sha256:${'b'.repeat(64)}`
const TEMPLATE = 'mttzzz/github-deploy-template-workflow'

const PROJECT = {
  Dockerfile: `FROM oven/bun:1.5.0-alpine@${DIGEST} AS base\n`,
  'lanes/runner.Dockerfile': `FROM oven/bun:1.5.0-debian@${DIGEST}\nRUN test "$(bun --version)" = "1.5.0"\n`,
  '.github/workflows/deploy.yml': `jobs:\n  app:\n\n    uses: ${TEMPLATE}/.github/workflows/app.yml@${SHA}\n    with:\n      bun_version: '1.5.0'\n`,
}

const roots: string[] = []
const cwd = process.cwd()
afterEach(() => {
  process.chdir(cwd)
  mock.restore()
})
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function createProject(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'pins-'))
  roots.push(root)
  for (const [file, text] of Object.entries({ ...PROJECT, ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return root
}

const sources = (bun: string, template = SHA): Sources => ({
  githubRelease: (repo) => (repo === 'oven-sh/bun' ? Promise.resolve(bun) : Promise.reject(new Error(`нет ${repo}`))),
  githubHead: (repo, branch) =>
    repo === TEMPLATE && branch === 'master' ? Promise.resolve(template) : Promise.reject(new Error(`нет ${repo}`)),
})

describe('отчёт о пинах', () => {
  it('всё свежее — issue пустая; пина, которого в проекте нет, в отчёте тоже нет', async () => {
    const root = createProject()
    const report = await checkPins(root, await loadPins(root), sources('bun-v1.5.0'))
    expect(report.states.map(({ pin, where }) => [pin.id, where])).toEqual([
      ['bun', 'Dockerfile:1 и ещё 3'],
      ['deploy-template', '.github/workflows/deploy.yml:4'],
    ])
    expect([report.problems, issueBody(report)]).toEqual([[], ''])
  })

  it('отставание названо с местом и порядком обновления', async () => {
    const root = createProject()
    const body = issueBody(await checkPins(root, await loadPins(root), sources('bun-v1.10.0', 'c'.repeat(40))))
    expect(body).toContain('- Bun: пин **1.5.0**, вышла **1.10.0** (`Dockerfile:1 и ещё 3`)')
    expect(body).toContain('- шаблон выкатки: пин **aaaaaaa**, вышла **ccccccc**')
    expect(body).toContain('docker buildx imagetools inspect')
  })

  it('источник молчит или пин разошёлся — проблема, а не «всё свежее»', async () => {
    const root = createProject({ 'services/tool/Dockerfile': `FROM oven/bun:1.4.0-alpine@${DIGEST}\n` })
    const silent = { ...sources('bun-v1.5.0'), githubHead: () => Promise.reject(new Error('HTTP 502')) }
    const { states, problems } = await checkPins(root, await loadPins(root), silent)
    expect(states).toEqual([])
    expect(problems).toEqual([
      'bun: пин «bun» разошёлся: Dockerfile:1 = 1.5.0, services/tool/Dockerfile:1 = 1.4.0',
      'deploy-template: HTTP 502',
    ])
  })

  it('пины проекта добавляются к общим', async () => {
    const root = createProject({
      Dockerfile: `${PROJECT.Dockerfile}ARG TOOL_VERSION=2.0.0\n`,
      'scripts/deps-pins.ts': `export default [{
        id: 'tool', title: 'tool', latest: async () => '2.1.0',
        sites: [{ files: 'Dockerfile', pattern: /^ARG TOOL_VERSION=(?<v>.+)$/u }],
      }]\n`,
    })
    const { states } = await checkPins(root, await loadPins(root), sources('bun-v1.5.0'))
    expect(states.map(({ pin, behind }) => [pin.id, behind])).toEqual([
      ['bun', false],
      ['deploy-template', false],
      ['tool', true],
    ])
  })

  it('версии сравниваются числами', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.5.0', '1.5.1')).toBeLessThan(0)
    expect(compareVersions('1.5', '1.5.0')).toBe(0)
  })
})

function stubGithub(answer: () => Response): void {
  spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async () => answer(), { preconnect: () => {} }))
  spyOn(console, 'log').mockImplementation(() => {})
}

describe('команда', () => {
  it('отдаёт шагу workflow число отставших и многострочный текст issue', async () => {
    const root = createProject()
    process.chdir(root)
    stubGithub(() => Response.json({ tag_name: 'bun-v1.6.0', sha: SHA }))
    await main(['--github-output', join(root, 'out.txt')])

    const output = readFileSync(join(root, 'out.txt'), 'utf8')
    const { end, body } = /^count=1\nbody<<(?<end>\S+)\n(?<body>[\s\S]*)\n\k<end>\n$/u.exec(output)?.groups ?? {}
    expect(end).toBeString()
    expect(body).toContain('- Bun: пин **1.5.0**, вышла **1.6.0**')
    expect(body?.split('\n').length).toBeGreaterThan(3)
  })

  it('GitHub отказал — команда падает и ничего не пишет: иначе workflow закрыл бы issue', async () => {
    const root = createProject()
    process.chdir(root)
    stubGithub(() => new Response('', { status: 403 }))
    await expect(main(['--github-output', join(root, 'out.txt')])).rejects.toThrow('bun: https://api.github.com')
    expect(() => readFileSync(join(root, 'out.txt'))).toThrow()
  })
})
