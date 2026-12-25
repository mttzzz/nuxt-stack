import { DEPLOY_TEMPLATE, WORKFLOWS } from '../../cli/pins.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'

export interface Release {
  file: string
  values: unknown
}

/** A call of the shared rollout template: one job of one workflow. */
export interface Deployment {
  file: string
  /** The template commit: everything after `@`. */
  pin: string
  /** This workflow's `push` event and its other events. */
  events: unknown
  inputs: Record<string, unknown>
  /** A rollout of the app, not of a neighboring service with its own image. */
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
        /* The template finds the values itself by the image suffix: the main release and the additional ones. */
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
 * The file the rollout builds the app image from: with `build_mode: host` it is `Dockerfile.host` with a
 * ready `.output`, otherwise `Dockerfile`, where the app is built inside.
 */
export function appDockerfile(project: Checkout): string {
  const app = deployments(project).find(({ isApp }) => isApp)
  const own = textAt(app?.inputs, 'dockerfile')
  if (own !== '') return own
  return at(app?.inputs, 'build_mode') === 'host' ? HOST_DOCKERFILE : MAIN_DOCKERFILE
}

/** The app's releases: they all have one image, hence one server and one shutdown. */
export function appReleases(project: Checkout): Release[] {
  return deployments(project)
    .filter(({ isApp }) => isApp)
    .flatMap(({ releases }) => releases)
}

const TEMPLATE_HELM_TIMEOUT = '15m'
const HELM_DEFAULT_WAIT_S = 300

/** How many seconds helm waits for hooks and pod readiness. */
export function helmWaitSeconds({ file, inputs }: Deployment): number {
  if (inputs.helm_atomic !== true) return HELM_DEFAULT_WAIT_S
  const duration = 'helm_timeout' in inputs ? textAt(inputs, 'helm_timeout') : TEMPLATE_HELM_TIMEOUT
  const parts = /^(?:(?<h>\d+)h)?(?:(?<m>\d+)m)?(?:(?<s>\d+)s)?$/u.exec(duration)?.groups
  if (duration === '' || parts === undefined)
    throw new Error(`${file}: helm_timeout «${duration}» — нужен вид 12m или 1h30m`)
  return Number(parts.h ?? 0) * 3600 + Number(parts.m ?? 0) * 60 + Number(parts.s ?? 0)
}

/* GitHub filter glob: `*` does not cross `/`, `**` does. */
function matchesGlob(glob: string, path: string): boolean {
  const pattern = glob
    .split('**')
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, String.raw`\$&`).replaceAll('*', '[^/]*'))
    .join('.*')
  return new RegExp(`^${pattern}$`, 'u').test(path)
}

/** Whether GitHub will run the workflow on a change to this file. */
export function triggersOn({ events }: Deployment, path: string): boolean {
  const ignored = list(at(events, 'push.paths-ignore')).map(String)
  if (ignored.some((glob) => matchesGlob(glob, path))) return false
  const paths = list(at(events, 'push.paths')).map(String)
  /* The last match wins: `!` excludes a path, a regular pattern after it brings it back. */
  const last = paths.findLast((entry) => matchesGlob(entry.replace(/^!/u, ''), path))
  return paths.length === 0 || (last !== undefined && !last.startsWith('!'))
}
