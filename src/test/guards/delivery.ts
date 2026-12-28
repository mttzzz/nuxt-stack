import { at, type Checkout, list, record, textAt } from './checkout.ts'
import {
  appDockerfile,
  appReleases,
  type Deployment,
  deployments,
  helmWaitSeconds,
  HOST_DOCKERFILE,
  MAIN_DOCKERFILE,
  type Release,
  triggersOn,
  VALUES,
} from './deployment.ts'
import { copies, parseStages } from './dockerfile.ts'
import { defineGuard } from './guard.ts'
import { walkImports } from './imports.ts'
import { expandScripts } from './test-code.ts'

/* The template issues the rollout job a one-hour kubeconfig: within that hour
   each release both waits for readiness and rolls back on failure. */
const KUBECONFIG_TTL_S = 3600
/* Pull the image to a new node, start and pass the probe. */
const COLD_START_S = 600
const POD_START_S = 60
const DEFAULT_GRACE_S = 30

/* The chart's values schema is closed: a key the version does not know fails the render mid-rollout. */
const CHART_KEYS: Record<string, string> = {
  'app.migrations': '1.5.0',
  'app.kind': '1.10.0',
  'app.replicasFromAutoscaler': '1.12.0',
  'app.priorityClassName': '1.13.0',
  'httpRoute.passAcceptEncoding': '1.14.0',
  'app.podSecurity': '1.15.0',
}

/* What the image is built from. */
const IN_IMAGE = [
  'Dockerfile',
  'Dockerfile.host',
  'Dockerfile.host.dockerignore',
  'app/x.vue',
  'bun.lock',
  'drizzle/x/migration.sql',
  'modules/x.ts',
  'nuxt.config.ts',
  'package.json',
  'patches/x.patch',
  'public/x.txt',
  'server/x.ts',
  'shared/x.ts',
]

/* What is not in the image: a change to it does not change production and must not roll it out. */
const NOT_IN_IMAGE = [
  '.env.test',
  '.github/workflows/x.yml',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  'README.md',
  'docs/x.md',
  'lanes/lane.toml',
  'lefthook.yml',
  'playwright.config.ts',
  'test/x.test.ts',
]

/** Lower bound of the range: for `^1.5.0` it is 1.5.0, `1.x` has none. */
function lowestVersion(range: string): string | undefined {
  return /^(?:\^|~|>=|=)?\s*v?(?<version>\d+\.\d+(?:\.\d+)?)$/u.exec(range)?.groups?.version
}

function isAtLeast(version: string, floor: string): boolean {
  return version.localeCompare(floor, 'en', { numeric: true }) >= 0
}

/** How long helm must wait for a release whose new pod starts only after the old one is gone. */
function replacementSeconds({ values }: Release): number {
  const once = Number(at(values, 'app.terminationGracePeriodSeconds') ?? DEFAULT_GRACE_S) + POD_START_S
  if (textAt(values, 'app.kind') === 'StatefulSet') return Number(at(values, 'app.replicas') ?? 1) * once
  return textAt(values, 'app.strategy.type') === 'Recreate' ? once : 0
}

/** Files whose change changes production: everything the image copies and everything the rollout itself executes. */
function shippedFiles(project: Checkout, { file: workflow, isApp, inputs, releases }: Deployment): string[] {
  const values = releases.map(({ file }) => file)
  if (!isApp) return [workflow, textAt(inputs, 'dockerfile'), ...values]
  const copied = parseStages(project.text(appDockerfile(project)))
    .flatMap(copies)
    .filter(({ from }) => from === undefined)
    .flatMap(({ sources }) => sources)
    .filter((path) => !/^(?:\.output|node_modules)(?:\/|$)/u.test(path))
    /* A directory is checked via a file inside it: the bare name would not match `!docs/**` or `docs/**`. */
    .map((path) => (project.files(`${path}/**/*`).length > 0 ? `${path}/x` : path))
  const build = expandScripts(project, 'bun run build:host')
  const scripts: string[] = build.match(/\bscripts\/[\w./-]+\.ts\b/gu) ?? []
  if (inputs.publish_assets_cdn === true) scripts.push('scripts/publish-assets.ts')
  const code = scripts
    .filter((script) => project.exists(script))
    .flatMap((script) => Array.from(walkImports(project, script).files))
  const sources = IN_IMAGE.filter((path) => project.exists(path.split('/')[0] ?? path))
  return [...new Set([...sources, ...values, ...copied, ...code])]
}

/** Files whose change does not affect production. */
function foreignFiles(project: Checkout, { isApp, inputs }: Deployment): string[] {
  if (!isApp) {
    /* A service with its own build context does not see the app's code. */
    const isStandalone = !['', '.'].includes(textAt(inputs, 'docker_context'))
    return isStandalone ? ['Dockerfile.host', 'deploy/values.yaml', 'lanes/lane.toml', 'server/x.ts'] : []
  }
  const services = deployments(project).filter((other) => !other.isApp)
  const dockerfiles = services.map((service) => textAt(service.inputs, 'dockerfile'))
  const values = services.flatMap((service) => service.releases).map(({ file }) => file)
  return [...NOT_IN_IMAGE, ...dockerfiles, ...values]
}

const isMainOnly = ({ events }: Deployment): boolean => list(at(events, 'push.branches')).join() === 'main'

export interface DeployWorkflowsOptions {
  /** The production bucket: the rollout must publish the chunks there. */
  prodBucket?: string
  /** Project files beyond the usual ones whose change must trigger a production rollout or must not. */
  ships?: readonly string[]
  skips?: readonly string[]
  /** The app is rolled out only by hand, and why: `workflow_dispatch` without `push`. */
  manual?: string
}

/** Rollout workflows. Each value is edited in one place, but the rollout breaks in another, and that shows only in production. */
export const deployWorkflowsGuard = defineGuard(
  'Выкатка',
  (project, { prodBucket, ships = [], skips = [], manual }: DeployWorkflowsOptions = {}) => {
    const isManual = ({ isApp }: Deployment): boolean => isApp && manual !== undefined
    const byPush = (): Deployment[] => deployments(project).filter((deployment) => !isManual(deployment))
    return {
      'шаблон закреплён одним полным SHA'() {
        const calls = deployments(project)
        const pins = new Set(calls.map(({ pin }) => pin))
        const problems = calls
          .filter(({ pin }) => !/^[0-9a-f]{40}$/u.test(pin))
          .map(
            ({ file, pin }) => `${file}: шаблон @${pin} — нужен полный SHA, иначе выкатка меняется без нашего коммита`,
          )
        if (pins.size > 1) problems.push(`шаблон закреплён на разных коммитах: ${[...pins].join(', ')}`)
        return problems
      },
      'упавшая выкатка красная и откатывается'() {
        return deployments(project)
          .filter(({ inputs }) => inputs.helm_atomic !== true)
          .map(({ file }) => `${file}: helm_atomic: true`)
      },
      'катит пуш в main, повторить можно руками'() {
        const calls = deployments(project)
        return [
          ...calls
            .filter((call) => !isManual(call) && !isMainOnly(call))
            .map(
              ({ file, isApp }) =>
                `${file}: on.push.branches: [main]${isApp ? "; катите только руками — deployWorkflows: { manual: 'почему' }" : ''}`,
            ),
          ...calls
            .filter((call) => isManual(call) && at(call.events, 'push') !== undefined)
            .map(({ file }) => `${file}: on.push, а deployWorkflows.manual обещает выкатку только руками`),
          /* YAML returns an event with no settings as null, not undefined. */
          ...calls
            .filter(({ events }) => at(events, 'workflow_dispatch') === undefined)
            .map(({ file }) => `${file}: нет workflow_dispatch`),
          ...calls
            .filter(
              ({ events }) => at(events, 'push.paths') !== undefined && at(events, 'push.paths-ignore') !== undefined,
            )
            .map(({ file }) => `${file}: paths и paths-ignore вместе GitHub не принимает — оставьте один фильтр`),
        ]
      },
      'ожидание helm вмещает старт подов и укладывается в срок доступа к кластеру'() {
        return deployments(project).flatMap((deployment) => {
          const wait = helmWaitSeconds(deployment)
          const needed = Math.max(COLD_START_S, ...deployment.releases.map(replacementSeconds))
          const total = deployment.releases.length * 2 * wait
          if (wait < needed) return [`${deployment.file}: helm_timeout ${wait} с, а подам нужно до ${needed} с`]
          return total < KUBECONFIG_TTL_S
            ? []
            : [
                `${deployment.file}: ожидание и откат займут до ${total} с, а доступ к кластеру живёт ${KUBECONFIG_TTL_S} с`,
              ]
        })
      },
      'версия чарта знает все ключи values'() {
        return deployments(project).flatMap(({ file, inputs, releases }) => {
          const range = textAt(inputs, 'chart_version')
          const lowest = lowestVersion(range)
          return Object.entries(CHART_KEYS)
            .filter(([key]) => releases.some(({ values }) => at(values, key) !== undefined))
            .filter(([, floor]) => lowest === undefined || !isAtLeast(lowest, floor))
            .map(([key, floor]) => `${file}: chart_version '${range}' — values с ${key} требуют не ниже ^${floor}`)
        })
      },
      'чанки публикуются в бакет прода'() {
        return deployments(project)
          .filter(({ inputs }) => inputs.publish_assets_cdn === true)
          .flatMap(({ file, inputs }) => {
            if (inputs.build_mode !== 'host') return [`${file}: publish_assets_cdn работает только с build_mode: host`]
            return prodBucket === undefined || inputs.publish_assets_bucket === prodBucket
              ? []
              : [
                  `${file}: publish_assets_bucket ${textAt(inputs, 'publish_assets_bucket')}, а бакет прода — ${prodBucket}`,
                ]
          })
      },
      async 'правка того, что едет в прод, запускает выкатку'() {
        /* The news are read from their folder at the build: an entry alone is a rollout too. */
        const news = textAt(await project.nuxtConfig(), 'stack.voice.news').replace(/^\.\/|\/$/gu, '')
        const own = news === '' ? ships : [...ships, `${news}/x.md`]
        return byPush().flatMap((deployment) =>
          [...shippedFiles(project, deployment), ...(deployment.isApp ? own : [])]
            .filter((path) => !triggersOn(deployment, path))
            .map((path) => `${deployment.file}: ${path} не проходит фильтр путей — правка осталась бы только в git`),
        )
      },
      'правка того, чего в проде нет, выкатку не запускает'() {
        return byPush().flatMap((deployment) =>
          [...foreignFiles(project, deployment), ...(deployment.isApp ? skips : [])]
            .filter((path) => triggersOn(deployment, path))
            .map((path) => `${deployment.file}: ${path} проходит фильтр путей — исключите его`),
        )
      },
    }
  },
)

/* The bucket name is in the address as a subdomain, or, in storage with path-style addressing, as the first segment. */
function namesBucket(address: string, bucket: string): boolean {
  const { hostname, pathname } = new URL(address)
  return bucket !== '' && (hostname.startsWith(`${bucket}.`) || pathname.split('/')[1] === bucket)
}

/* For a pod on the DigitalOcean network, DNS returns a private Spaces address instead of the public one.
   An "outbound" rule usually excludes private networks, and the chunk request hangs silently until its
   deadline, then responds 502. The address itself cannot be learned from the files, so what counts as open
   is either a private network named in the rule or the whole internet without a single exception
   among the private ones. */
const SPACES_DOMAIN = '.digitaloceanspaces.com'
const PRIVATE_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']

const numberOf = (address: string): number => address.split('.').reduce((total, part) => total * 256 + Number(part), 0)

/** Whether an IPv4 network like `10.1.0.0/16` lies entirely within another. */
function isWithin(inner: string, outer: string): boolean {
  const [address = '', innerPrefix = '32'] = inner.split('/')
  const [network = '', prefix = '32'] = outer.split('/')
  const size = 2 ** (32 - Number(prefix))
  return (
    Number(innerPrefix) >= Number(prefix) &&
    Math.floor(numberOf(address) / size) === Math.floor(numberOf(network) / size)
  )
}

const isPrivate = (cidr: string): boolean => PRIVATE_NETWORKS.some((network) => isWithin(cidr, network))

/** Whether `networkPolicy.egress` lets the pod reach port 443 of at least one private address. */
function reachesPrivate(egress: unknown): boolean {
  return list(egress).some((rule) => {
    const ports = list(at(rule, 'ports'))
    if (ports.length > 0 && !ports.some((entry) => at(entry, 'port') === 443)) return false
    const peers = list(at(rule, 'to'))
    /* Without a destination the rule opens the port to everyone. */
    if (peers.length === 0) return true
    return peers.some((peer) => {
      const cidr = textAt(peer, 'ipBlock.cidr')
      if (cidr === '') return false
      if (isPrivate(cidr)) return true
      const isClosed = list(at(peer, 'ipBlock.except')).map(String).some(isPrivate)
      return !isClosed && PRIVATE_NETWORKS.every((network) => isWithin(network, cidr))
    })
  })
}

/** A tab opened before a rollout requests the previous build's chunks, and the new image lacks them:
 * the CDN or the server itself serves them from the bucket. */
export const oldChunksGuard = defineGuard('Чанки прошлых сборок', (project) => ({
  /* A script of the project's own once left the compressed copies out, and the CDN served everybody plain files without a word. */
  'the build is published by the package'() {
    const script = 'scripts/publish-assets.ts'
    if (!deployments(project).some(({ isApp, inputs }) => isApp && inputs.publish_assets_cdn === true)) return []
    return project.exists(script) && project.text(script).includes('@mttzzz/nuxt-stack/cli/publish-assets')
      ? []
      : [`${script}: publish the build with \`publishAssets\` of @mttzzz/nuxt-stack/cli/publish-assets`]
  },
  async 'вкладка, открытая до выкатки, найдёт свои чанки'() {
    const config = await project.nuxtConfig()
    const address = textAt(config, 'stack.deployGuard.oldChunksFrom')
    /* The server usually gets the CDN address at startup, and the build does not know it. */
    const cdn = textAt(config, 'app.cdnURL') || textAt(project.yaml('deploy/values.yaml'), 'env.NUXT_APP_CDN_URL')
    if (address === '') {
      return cdn === ''
        ? [
            'nuxt.config.ts: ни CDN, ни stack.deployGuard.oldChunksFrom — вкладка, открытая до выкатки, не найдёт своих чанков',
          ]
        : []
    }
    if (cdn !== '') {
      return [
        `stack.deployGuard.oldChunksFrom лишний: чанки прошлых сборок есть на CDN ${cdn}, сервер берёт их оттуда сам`,
      ]
    }
    return deployments(project)
      .filter(({ isApp }) => isApp)
      .flatMap(({ file, inputs }) => {
        if (inputs.publish_assets_cdn !== true) {
          return [`${file}: publish_assets_cdn: true — иначе в бакете oldChunksFrom нет ни одного чанка`]
        }
        const bucket = textAt(inputs, 'publish_assets_bucket')
        return namesBucket(address, bucket)
          ? []
          : [`${file}: publish_assets_bucket «${bucket}», а сервер ищет чанки в ${address}`]
      })
  },
  async 'своя сетевая политика пускает под к бакету'() {
    const address = textAt(await project.nuxtConfig(), 'stack.deployGuard.oldChunksFrom')
    if (address === '' || !new URL(address).hostname.endsWith(SPACES_DOMAIN)) return []
    return deployments(project)
      .filter(({ isApp }) => isApp)
      .flatMap(({ releases }) => releases)
      .filter(({ values }) => at(values, 'app.networkPolicy.enabled') === true)
      .filter(({ values }) => !reachesPrivate(at(values, 'app.networkPolicy.egress')))
      .map(
        ({ file }) =>
          `${file}: networkPolicy.egress не пускает на порт 443 частных адресов — внутри сети DigitalOcean бакет отвечает по такому. Какой он, скажет Bun.dns.lookup('${new URL(address).hostname}') в поде`,
      )
  },
}))

const READINESS = '/api/health/ready'

export interface MigrationJobOptions {
  /** The migrator's secret, if it differs from the pods' one: for example, with its own database role. */
  secret?: string
}

/**
 * The chart's migration Job. The schema is changed by this Job, not by the starting pod. The bundle name, the
 * secret and the deadlines are written in different files, and a mismatch shows only as a red rollout.
 */
export const migrationJobGuard = defineGuard('Job миграций', (project, { secret }: MigrationJobOptions = {}) => {
  function migrating(): { release: Release; deployment: Deployment; bundle: string } {
    for (const deployment of deployments(project)) {
      const release = deployment.releases.find(({ values }) => at(values, 'app.migrations.enabled') === true)
      const command = list(at(release?.values, 'app.migrations.command')).map(String)
      if (release !== undefined) return { release, deployment, bundle: command.at(-1) ?? '' }
    }
    throw new Error('deploy/values.yaml: app.migrations.enabled: true — миграции катит Job, а не старт пода')
  }

  return {
    'бандл собирают после Nuxt, во всех режимах'() {
      /* The Nuxt build cleans `.output`: a bundle put there earlier would be lost. */
      const { bundle } = migrating()
      const output = `--outfile=.output/${bundle}`
      const isAfterNuxt = (build: string): boolean =>
        build.includes(output) && build.lastIndexOf(output) > build.lastIndexOf('nuxt build')
      const problems: string[] = []
      if (!/^[\w-]+\.mjs$/u.test(bundle))
        problems.push(`app.migrations.command: последним словом нужен бандл, а там «${bundle}»`)
      if (appDockerfile(project) === HOST_DOCKERFILE && !isAfterNuxt(expandScripts(project, 'bun run build:host'))) {
        problems.push(`package.json: build:host после nuxt build должен собирать ${output}`)
      }
      if (project.exists(MAIN_DOCKERFILE)) {
        const steps = parseStages(project.text(MAIN_DOCKERFILE)).flatMap(({ instructions }) => instructions)
        const build = steps.filter((step) => step.startsWith('RUN ')).map((step) => expandScripts(project, step))
        if (!isAfterNuxt(build.join('\n'))) {
          problems.push(`${MAIN_DOCKERFILE}: после сборки Nuxt нужен RUN с ${output}`)
        }
      }
      return problems
    },
    'образ проверяет, что бандл приехал, и несёт миграции'() {
      const { bundle } = migrating()
      const shipped = appDockerfile(project)
      const image = parseStages(project.text(shipped)).at(-1)
      const isChecked = image?.instructions.some(
        (step) => step.startsWith('RUN ') && step.includes(`test -f ./${bundle}`),
      )
      const problems = isChecked ? [] : [`${shipped}: нет проверки RUN test -f ./${bundle}`]
      for (const file of [HOST_DOCKERFILE, MAIN_DOCKERFILE].filter((name) => project.exists(name))) {
        const last = parseStages(project.text(file)).at(-1)
        const hasDrizzle = last !== undefined && copies(last).some(({ target }) => target === './drizzle')
        if (!hasDrizzle) problems.push(`${file}: каталог drizzle должен лечь в ./drizzle — мигратор ищет его там`)
      }
      return problems
    },
    'берёт секрет, в котором лежит адрес базы'() {
      /* On first install the chart does not attach the release secret to this Job: the name is hand-typed and lags behind renames. */
      const { release } = migrating()
      const own = textAt(release.values, 'app.secretName') || `${textAt(release.values, 'app.name')}-env-secret`
      const expected = secret ?? own
      const names = list(at(release.values, 'app.migrations.envFrom')).map((source) => textAt(source, 'secretRef.name'))
      return names.includes(expected) ? [] : [`${release.file}: в app.migrations.envFrom нет secretRef ${expected}`]
    },
    'падает по своему сроку раньше, чем helm перестанет ждать'() {
      /* Otherwise helm would roll the release back, and the Job would still be finishing migrations after the rollback. */
      const { release, deployment } = migrating()
      const deadline = Number(at(release.values, 'app.migrations.activeDeadlineSeconds') ?? COLD_START_S)
      const wait = helmWaitSeconds(deployment)
      return deadline + POD_START_S <= wait
        ? []
        : [`${release.file}: activeDeadlineSeconds ${deadline} и старт пода не помещаются в ожидание helm ${wait} с`]
    },
    'расписания pg-boss ведёт один релиз'() {
      if (!('pg-boss' in project.dependencies())) return []
      const modes = appReleases(project)
        .map(({ file, values }) => ({ file, value: at(values, 'env.NUXT_JOBS_SCHEDULE') }))
        .filter(({ value }) => value !== undefined)
      return modes.length === 1 && modes[0]?.value === '1'
        ? []
        : [
            `deploy/: NUXT_JOBS_SCHEDULE: '1' (строкой) нужен ровно в одном релизе приложения, сейчас — в ${modes.length}`,
          ]
    },
    'под готов только после проверки базы и шины'() {
      const { release } = migrating()
      const path = textAt(release.values, 'app.readinessProbePath')
      if (path !== READINESS || path === textAt(release.values, 'app.probePath')) {
        return [`${release.file}: readinessProbePath: ${READINESS}, отдельно от probePath`]
      }
      return project.exists(`server${READINESS}.get.ts`) ? [] : [`server${READINESS}.get.ts: ручки пробы нет`]
    },
  }
})

/* Signal delivery, the probe period and the process exit itself. */
const EXIT_MARGIN_S = 15

export interface ShutdownBudgetOptions {
  /** `budgetMs` from the plugin's `defineGracefulShutdown({ … })`. */
  budgetMs: number
}

/** The pod's grace period fits its shutdown: after it comes SIGKILL, and unfinished work (a request, an email, a job result) is lost. */
export const shutdownBudgetGuard = defineGuard('Выключение пода', (project, { budgetMs }: ShutdownBudgetOptions) => ({
  'terminationGracePeriodSeconds вмещает паузу, дренаж и запас'() {
    return appReleases(project).flatMap(({ file, values }) => {
      const grace = Number(at(values, 'app.terminationGracePeriodSeconds') ?? DEFAULT_GRACE_S)
      const pause = Number(at(values, 'app.preStopSleepSeconds') ?? 0)
      const needed = Math.ceil(pause + budgetMs / 1000 + EXIT_MARGIN_S)
      return grace >= needed ? [] : [`${file}: terminationGracePeriodSeconds ${grace}, а нужно не меньше ${needed}`]
    })
  },
  'под уходит из балансировки раньше, чем получает SIGTERM'() {
    /* The gateway does not learn immediately that a pod is leaving: without a pause new requests go to a process
       that is already closing. */
    return appReleases(project)
      .filter(({ values }) => at(values, 'app.service.enabled') !== false)
      .filter(({ values }) => !(Number(at(values, 'app.preStopSleepSeconds')) > 0))
      .map(({ file }) => `${file}: нет app.preStopSleepSeconds — поставьте 5`)
  },
}))

/** Pods have no ServiceAccount token: the app does not call the cluster API, and whoever executed code in a pod would use it. */
export const serviceAccountTokenGuard = defineGuard('Токен ServiceAccount', (project) => ({
  'не монтируется ни в один релиз'() {
    const files = project.files(VALUES)
    if (files.length === 0) return ['deploy/: не найдено ни одного values']
    return files
      .filter((file) => at(project.yaml(file), 'app.automountServiceAccountToken') !== false)
      .map((file) => `${file}: app.automountServiceAccountToken: false`)
  },
}))

/** Helm reads the numbers of values as float64 and prints large and very small ones in scientific notation: `67108864` reaches the pod as `6.7108864e+07`. */
export const envNumbersGuard = defineGuard('Числа в env', (project) => ({
  'доходят до пода тем же текстом'() {
    return project.files(VALUES).flatMap((file) =>
      Object.entries(record(at(project.yaml(file), 'env')))
        .filter(([, value]) => {
          if (typeof value !== 'number' || value === 0) return false
          const exponent = Number(value.toExponential().split('e')[1])
          return exponent < -4 || exponent >= 6
        })
        .map(([key, value]) => `${file}: env.${key}: '${String(value)}' — в кавычках`),
    )
  },
}))
