import { existsSync, globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/* РЕЕСТР ВЕРСИЙ, КОТОРЫХ НЕТ В package.json: образы, Bun в CI, SHA шаблона выкатки. Боты обновлений этих строк не видят, а плавающий тег
   менял бы прод без коммита. Общие для всех проектов пины заданы здесь, свои проект добавляет в `scripts/deps-pins.ts`. */

/** Где узнать последнюю версию. */
export interface Sources {
  /** Тег последнего релиза GitHub как есть: `v4.0.24`, `bun-v1.5.0`. */
  githubRelease: (repo: string) => Promise<string>
  /** Полный SHA головы ветки. */
  githubHead: (repo: string, branch: string) => Promise<string>
}

export interface PinSite {
  /** Файл или глоб от корня проекта. */
  files: string
  /** Строка с пином; версия — в группе `v`. */
  pattern: RegExp
  /** Пина может не быть. Без этого пустой поиск — ошибка: пин переехал или сменил форму. */
  optional?: true
}

export interface Pin {
  id: string
  title: string
  /** Все места, где версия записана: они обязаны совпадать. */
  sites: readonly PinSite[]
  /** Сравнивать целиком (SHA коммита), а не как номер версии. */
  exact?: true
  /** Порядок обновления: попадает в issue, когда пин отстал. */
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

/** Общие пины и пины проекта. Файл проекта берёт отсюда только типы: проверка в CI идёт без `node_modules`. */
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

/** Строки проекта, в которых записан пин. */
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
  /** Первое место, `файл:строка`, и сколько ещё подтвердили ту же версию. */
  where: string
}

/** Версия пина в репозитории; `undefined` — такого пина в проекте нет. */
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
