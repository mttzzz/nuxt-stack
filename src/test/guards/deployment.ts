import { DEPLOY_TEMPLATE, WORKFLOWS } from '../../cli/pins.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'

export interface Release {
  file: string
  values: unknown
}

/** Вызов общего шаблона выкатки: один job одного workflow. */
export interface Deployment {
  file: string
  /** Коммит шаблона — всё, что после `@`. */
  pin: string
  /** Событие `push` этого workflow и его остальные события. */
  events: unknown
  inputs: Record<string, unknown>
  /** Выкатка приложения, а не соседнего сервиса со своим образом. */
  isApp: boolean
  releases: Release[]
}

export const VALUES = 'deploy/{values,release}*.yaml'
const TEMPLATE_CALL = `${DEPLOY_TEMPLATE}/.github/workflows/app.yml@`

export function deployments(project: Checkout): Deployment[] {
  const found = project.files(WORKFLOWS).flatMap((file) => {
    const workflow = project.yaml(file)
    return Object.values(record(at(workflow, 'jobs')))
      .filter((job) => textAt(job, 'uses').startsWith(TEMPLATE_CALL))
      .map((job): Deployment => {
        const inputs = record(at(job, 'with'))
        /* Шаблон сам находит values по суффиксу образа: основной релиз и дополнительные. */
        const suffix = textAt(inputs, 'image_suffix')
        const files = project
          .files(`deploy/values${suffix}.yaml`)
          .concat(project.files(`deploy/release${suffix}.*.yaml`))
        return {
          file,
          pin: textAt(job, 'uses').slice(TEMPLATE_CALL.length),
          events: at(workflow, 'on'),
          inputs,
          isApp: suffix === '',
          releases: files.map((release) => ({ file: release, values: project.yaml(release) })),
        }
      })
  })
  if (!found.some(({ isApp }) => isApp)) {
    throw new Error(`${WORKFLOWS}: ни один workflow не выкатывает приложение шаблоном ${DEPLOY_TEMPLATE}`)
  }
  return found
}

export const HOST_DOCKERFILE = 'Dockerfile.host'
export const MAIN_DOCKERFILE = 'Dockerfile'

/**
 * Файл, из которого выкатка собирает образ приложения: при `build_mode: host` это `Dockerfile.host` с готовым `.output`, иначе — `Dockerfile`,
 * где приложение собирается внутри.
 */
export function appDockerfile(project: Checkout): string {
  const app = deployments(project).find(({ isApp }) => isApp)
  const own = textAt(app?.inputs, 'dockerfile')
  if (own !== '') return own
  return at(app?.inputs, 'build_mode') === 'host' ? HOST_DOCKERFILE : MAIN_DOCKERFILE
}

/** Релизы приложения: у всех один образ, значит, один сервер и одно выключение. */
export function appReleases(project: Checkout): Release[] {
  return deployments(project)
    .filter(({ isApp }) => isApp)
    .flatMap(({ releases }) => releases)
}

const TEMPLATE_HELM_TIMEOUT = '15m'
const HELM_DEFAULT_WAIT_S = 300

/** Сколько секунд helm ждёт hook-и и готовность подов. */
export function helmWaitSeconds({ file, inputs }: Deployment): number {
  if (inputs.helm_atomic !== true) return HELM_DEFAULT_WAIT_S
  const duration = 'helm_timeout' in inputs ? textAt(inputs, 'helm_timeout') : TEMPLATE_HELM_TIMEOUT
  const parts = /^(?:(?<h>\d+)h)?(?:(?<m>\d+)m)?(?:(?<s>\d+)s)?$/u.exec(duration)?.groups
  if (duration === '' || parts === undefined)
    throw new Error(`${file}: helm_timeout «${duration}» — нужен вид 12m или 1h30m`)
  return Number(parts.h ?? 0) * 3600 + Number(parts.m ?? 0) * 60 + Number(parts.s ?? 0)
}

/* Глоб фильтра GitHub: `*` не переходит через `/`, `**` переходит. */
function matchesGlob(glob: string, path: string): boolean {
  const pattern = glob
    .split('**')
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, String.raw`\$&`).replaceAll('*', '[^/]*'))
    .join('.*')
  return new RegExp(`^${pattern}$`, 'u').test(path)
}

/** Запустит ли GitHub workflow на правку этого файла. */
export function triggersOn({ events }: Deployment, path: string): boolean {
  const ignored = list(at(events, 'push.paths-ignore')).map(String)
  if (ignored.some((glob) => matchesGlob(glob, path))) return false
  const paths = list(at(events, 'push.paths')).map(String)
  /* Побеждает последнее совпадение: `!` исключает путь, обычный шаблон после него возвращает. */
  const last = paths.findLast((entry) => matchesGlob(entry.replace(/^!/u, ''), path))
  return paths.length === 0 || (last !== undefined && !last.startsWith('!'))
}
