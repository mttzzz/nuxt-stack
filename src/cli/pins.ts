import { existsSync, globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/* REGISTRY OF VERSIONS THAT ARE NOT IN package.json: images, Bun in CI, the SHA of the rollout template.
   Update bots do not see these lines, and a floating tag would change production without a commit.
   Pins common to all projects are set here, a project adds its own in `scripts/deps-pins.ts`. */

/** Where to find out the latest version. */
export interface Sources {
  /** Tag of the latest GitHub release as is: `v4.0.24`, `bun-v1.5.0`. */
  githubRelease: (repo: string) => Promise<string>
  /** Full SHA of the branch head. */
  githubHead: (repo: string, branch: string) => Promise<string>
}

export interface PinSite {
  /** A file or glob from the project root. */
  files: string
  /** The line with the pin; the version is in group `v`. */
  pattern: RegExp
  /** The pin may be absent. Without this, an empty search is an error: the pin has moved or changed shape. */
  optional?: true
}

export interface Pin {
  id: string
  title: string
  /** All the places where the version is written: they must match. */
  sites: readonly PinSite[]
  /** Compare as a whole (a commit SHA), not as a version number. */
  exact?: true
  /** How to update: goes into the issue when the pin falls behind. */
  how?: string
  latest: (sources: Sources) => Promise<string>
}

export const DOCKERFILES = '{Dockerfile,Dockerfile.host,lanes/*.Dockerfile,services/*/Dockerfile}'
export const WORKFLOWS = '.github/workflows/*.{yml,yaml}'
export const DEPLOY_TEMPLATE = 'mttzzz/github-deploy-template-workflow'
const PROJECT_PINS = 'scripts/deps-pins.ts'

const VERSION = String.raw`(?<v>\d+\.\d+\.\d+)`
const DIGEST = String.raw`(?:@sha256:[0-9a-f]{64})?`
const regex = (source: string): RegExp => new RegExp(source, 'u')

const COMMON_PINS: readonly Pin[] = [
  {
    id: 'bun',
    title: 'Bun',
    sites: [
      { files: DOCKERFILES, pattern: regex(String.raw`^FROM oven/bun:${VERSION}-\w+${DIGEST}(?: AS \S+)?$`) },
      {
        files: DOCKERFILES,
        pattern: regex(String.raw`^RUN test "\$\(bun --version\)" = "${VERSION}"$`),
        optional: true,
      },
      { files: WORKFLOWS, pattern: regex(String.raw`^[ \t]+bun[_-]version: '${VERSION}'$`), optional: true },
    ],
    how: 'Bun: один патч во всех образах, раннере дорожки и workflow; digest — `docker buildx imagetools inspect oven/bun:<версия>-alpine` (раннеру — `-debian`).',
    latest: async (sources) => (await sources.githubRelease('oven-sh/bun')).replace(/^bun-v/u, ''),
  },
  {
    id: 'deploy-template',
    title: 'шаблон выкатки',
    exact: true,
    sites: [
      {
        files: WORKFLOWS,
        pattern: regex(String.raw`^[ \t]+uses: ${DEPLOY_TEMPLATE}/\.github/workflows/app\.yml@(?<v>[0-9a-f]{40})$`),
        optional: true,
      },
    ],
    how: 'Шаблон выкатки: прочитать дифф между пином и master, затем один и тот же SHA во всех workflow выкатки.',
    latest: (sources) => sources.githubHead(DEPLOY_TEMPLATE, 'master'),
  },
  {
    id: 'imgproxy',
    title: 'imgproxy',
    sites: [
      {
        files: DOCKERFILES,
        pattern: regex(String.raw`^FROM ghcr\.io/imgproxy/imgproxy:v${VERSION}${DIGEST}$`),
        optional: true,
      },
      {
        files: 'lanes/*.yaml',
        pattern: regex(String.raw`^[ \t]+image: ghcr\.io/imgproxy/imgproxy:v${VERSION}${DIGEST}$`),
        optional: true,
      },
    ],
    how: 'imgproxy: один тег и один digest индекса в Dockerfile сервиса и в манифесте дорожки, затем проверка обработки фото в дорожке.',
    latest: async (sources) => (await sources.githubRelease('imgproxy/imgproxy')).replace(/^v/u, ''),
  },
]

/** Common pins and project pins. The project file imports only types from here: the CI check runs without `node_modules`. */
export async function loadPins(root: string): Promise<readonly Pin[]> {
  const file = join(root, PROJECT_PINS)
  if (!existsSync(file)) return COMMON_PINS
  const { default: own }: { default: readonly Pin[] } = await import(file)
  return [...COMMON_PINS, ...own]
}

export interface PinLine {
  file: string
  line: number
  version: string
}

/** Project lines in which the pin is written. */
export function pinLines(root: string, { files, pattern }: PinSite): PinLine[] {
  return globSync(files, { cwd: root })
    .toSorted()
    .flatMap((file) => {
      const text = readFileSync(join(root, file), 'utf8')
      return Array.from(text.matchAll(new RegExp(pattern, 'gmu')), (match) => ({
        file,
        line: text.slice(0, match.index).split('\n').length,
        version: match.groups?.v ?? '',
      }))
    })
}

export interface PinReading {
  version: string
  /** The first place, as `file:line`, and how many more confirmed the same version. */
  where: string
}

/** The pin's version in the repository; `undefined` means the project has no such pin. */
export function readPin(root: string, pin: Pin): PinReading | undefined {
  const lines = pin.sites.flatMap((site) => {
    const found = pinLines(root, site)
    if (found.length === 0 && !site.optional) {
      throw new Error(`${site.files}: нет строки ${String(site.pattern)} — пин «${pin.id}» переехал или сменил форму`)
    }
    return found
  })
  const [first, ...rest] = lines
  if (first === undefined) return undefined
  const odd = rest.filter(({ version }) => version !== first.version)
  if (odd.length > 0) {
    const list = [first, ...odd].map(({ file, line, version }) => `${file}:${line} = ${version}`).join(', ')
    throw new Error(`пин «${pin.id}» разошёлся: ${list}`)
  }
  const place = `${first.file}:${first.line}`
  return { version: first.version, where: rest.length > 0 ? `${place} и ещё ${rest.length}` : place }
}
