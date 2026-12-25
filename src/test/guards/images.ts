import { DEPLOY_TEMPLATE, DOCKERFILES, WORKFLOWS } from '../../cli/pins.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { appDockerfile, HOST_DOCKERFILE as HOST, MAIN_DOCKERFILE as MAIN } from './deployment.ts'
import { apkPackages, copies, lineage, parseStages, type Stage } from './dockerfile.ts'
import { defineGuard } from './guard.ts'

const RUNNER = 'lanes/runner.Dockerfile'

interface BunImage {
  file: string
  version: string
  reference: string
}

function bunImages(project: Checkout): BunImage[] {
  return project.files(DOCKERFILES).flatMap((file) =>
    [...project.text(file).matchAll(/^FROM\s+(?<reference>oven\/bun:(?<version>[\d.]*)\S*)/gmu)].map(({ groups }) => ({
      file,
      version: groups?.version ?? '',
      reference: groups?.reference ?? '',
    })),
  )
}

/** The version Bun must match everywhere: the one in the first image. */
function bunVersion(project: Checkout): string {
  const [first] = bunImages(project)
  if (first === undefined) throw new Error('не найдено ни одного FROM oven/bun — проверять нечего')
  return first.version
}

/**
 * One Bun in the images, the lane runner and CI. A floating tag would change the production runtime on a
 * rebuild, and differing versions mean that tests do not run on what runs in production. The digest contents
 * cannot be checked from the text: `RUN test "$(bun --version)"` verifies them during the build.
 */
export const bunVersionGuard = defineGuard('Версия Bun', (project) => ({
  'каждый образ — точная версия с digest'() {
    const images = bunImages(project)
    if (images.length === 0) return ['не найдено ни одного FROM oven/bun — проверять нечего']
    return images
      .filter(({ reference }) => !/^oven\/bun:\d+\.\d+\.\d+-(?:alpine|debian)@sha256:[0-9a-f]{64}$/u.test(reference))
      .map(({ file, reference }) => `${file}: FROM ${reference} — нужен вид oven/bun:X.Y.Z-alpine@sha256:…`)
  },
  'версия одна на все образы'() {
    const version = bunVersion(project)
    return bunImages(project)
      .filter((image) => image.version !== version)
      .map((image) => `${image.file}: Bun ${image.version}, а в остальных образах ${version}`)
  },
  'сборка образа проверяет версию Bun'() {
    const version = bunVersion(project)
    return [project.exists(HOST) ? HOST : MAIN, RUNNER]
      .filter((file) => project.exists(file))
      .flatMap((file) => {
        const expected = `RUN test "$(bun --version)" = "${version}"`
        return project.text(file).includes(expected) ? [] : [`${file}: нет строки ${expected}`]
      })
  },
  'CI собирает и проверяет тем же Bun'() {
    const version = bunVersion(project)
    return project.files(WORKFLOWS).flatMap((file) =>
      Object.values(record(at(project.yaml(file), 'jobs'))).flatMap((job) => {
        const problems: string[] = []
        /* Without the input, the template and setup-bun install the latest Bun. */
        const builds = textAt(job, 'uses').startsWith(DEPLOY_TEMPLATE) && at(job, 'with.build_mode') === 'host'
        if (builds && at(job, 'with.bun_version') !== version)
          problems.push(`${file}: bun_version должен быть '${version}'`)
        for (const step of list(at(job, 'steps'))) {
          if (textAt(step, 'uses').startsWith('oven-sh/setup-bun@') && at(step, 'with.bun-version') !== version) {
            problems.push(`${file}: у oven-sh/setup-bun bun-version должен быть '${version}'`)
          }
        }
        return problems
      }),
    )
  },
}))

/** The file's stages and its image: `docker build` without a target builds the last stage. */
function readImage(project: Checkout, file: string): { stages: Stage[]; image: Stage } {
  const stages = parseStages(project.text(file))
  const image = stages.at(-1)
  if (image === undefined) throw new Error(`${file}: нет ни одного FROM`)
  return { stages, image }
}

const RUNTIME_DIRECTIVE = /^(?:ENV|USER|WORKDIR|EXPOSE|HEALTHCHECK|ENTRYPOINT|CMD) /iu

function difference(left: readonly string[], right: readonly string[]): string[] {
  return left.filter((item) => !right.includes(item))
}

/** CMD as a list of words; shell form or a missing CMD — `undefined`. */
function commandOf(image: Stage): string[] | undefined {
  const command = image.instructions.findLast((instruction) => /^CMD /iu.test(instruction))?.slice('CMD '.length)
  if (command === undefined || !command.startsWith('[')) return undefined
  return list(JSON.parse(command)).map(String)
}

function runtimeProblems({ instructions }: Stage): string[] {
  const missing = ['ENV NODE_ENV=production', 'USER bun', 'WORKDIR /app'].filter(
    (directive) => !instructions.includes(directive),
  )
  if (!instructions.some((instruction) => instruction.startsWith('HEALTHCHECK '))) missing.push('HEALTHCHECK')
  /* The connection idle time is set by stack.server.idleTimeoutSeconds, nobody reads the variable. */
  const dead = instructions.filter((instruction) => instruction.includes('NITRO_BUN_IDLE_TIMEOUT'))
  return [
    ...missing.map((directive) => `в образе нет «${directive}»`),
    ...dead.map((directive) => `«${directive}» ничего не делает — уберите`),
  ]
}

/* Every layer that split-output writes must arrive in the image exactly once. */
function layerProblems(split: Stage, image: Stage): string[] {
  const layers = split.instructions
    .map((instruction) => /^RUN bun \S*split-output\.ts \S+ (?<target>\S+) (?<count>\d+)$/u.exec(instruction)?.groups)
    .find((groups) => groups !== undefined)
  if (layers === undefined) return []
  const expected = Array.from({ length: Number(layers.count) }, (_, index) => `${layers.target}/b${index}`)
  const copied = copies(image)
    .filter(({ from }) => from === split.name)
    .flatMap(({ sources }) => sources)
  return [
    ...difference(expected, copied).map((path) => `слой ${path} не скопирован — его файлы пропадут из образа`),
    ...difference(copied, expected).map((path) => `COPY ${path}, а слоёв ${layers.count}`),
    ...copied.filter((path, index) => copied.indexOf(path) !== index).map((path) => `слой ${path} скопирован дважды`),
  ]
}

/** Packages without which the image builds but does not work in production: `['ffmpeg']`. */
export interface DockerfilesOptions {
  packages?: readonly string[]
}

/**
 * `Dockerfile` builds the app inside, `Dockerfile.host` packages a ready `.output`, yet they share one
 * production. A change to only one file would make the pod's behavior depend on the build mode: that is how
 * system packages vanish from the image. A project without `host` mode does not need the second file.
 */
export const dockerfilesGuard = defineGuard(
  'Образ приложения',
  (project, { packages = [] }: DockerfilesOptions = {}) => {
    const files = (): string[] => {
      const shipped = appDockerfile(project)
      return [shipped, ...[HOST, MAIN].filter((file) => file !== shipped && project.exists(file))]
    }
    const both = (): boolean => files().length > 1

    return {
      'оба файла собирают от одного образа'() {
        if (!both()) return []
        const [host, main] = [readImage(project, HOST), readImage(project, MAIN)].map(
          ({ stages, image }) => lineage(stages, image).at(-1)?.image,
        )
        return host === main ? [] : [`${HOST}: ${host}, а ${MAIN}: ${main}`]
      },
      'системные пакеты одинаковы'() {
        const [shipped = '', other = ''] = files()
        const [host = [], main = host] = files().map((file) => {
          const { stages, image } = readImage(project, file)
          return apkPackages(stages, image)
        })
        return [
          ...difference(main, host).map((name) => `${shipped}: нет пакета ${name}, который ставит ${other}`),
          ...difference(host, main).map((name) => `${other}: нет пакета ${name}, который ставит ${shipped}`),
          ...difference(packages, host).map((name) => `${shipped}: нет пакета ${name}, а проекту он нужен в проде`),
        ]
      },
      'директивы рантайма одинаковы'() {
        if (!both()) return []
        const [host = [], main = []] = [HOST, MAIN].map((file) =>
          readImage(project, file).image.instructions.filter((instruction) => RUNTIME_DIRECTIVE.test(instruction)),
        )
        return [
          ...difference(main, host).map((directive) => `${HOST}: нет «${directive}» из ${MAIN}`),
          ...difference(host, main).map((directive) => `${MAIN}: нет «${directive}» из ${HOST}`),
        ]
      },
      'процесс не под root, в production, с пробой'() {
        return files().flatMap((file) =>
          runtimeProblems(readImage(project, file).image).map((problem) => `${file}: ${problem}`),
        )
      },
      'CMD — сам сервер, без оболочки и миграций'() {
        /* A shell would take PID 1 and swallow SIGTERM: no draining would start. The rollout Job changes the schema, not a starting pod. */
        return files().flatMap((file) => {
          const command = commandOf(readImage(project, file).image)
          const isServer =
            command?.[0] === 'bun' && command.includes('server/index.mjs') && !/migrat/iu.test(command.join(' '))
          return isServer ? [] : [`${file}: CMD должен быть ["bun", "--bun", "run", "server/index.mjs"]`]
        })
      },
      'владельца файлов задаёт COPY'() {
        /* `chown -R` on a separate line doubles the image layer. */
        return files().flatMap((file) =>
          readImage(project, file)
            .stages.flatMap(({ instructions }) => instructions)
            .filter((instruction) => /\b(?:adduser|addgroup|chown -R)\b/u.test(instruction))
            .map(
              (instruction) =>
                `${file}: «${instruction}» — пользователь bun уже есть, владельца задаёт COPY --chown=bun:bun`,
            ),
        )
      },
      '.output доезжает целиком, когда разложен на слои'() {
        const shipped = appDockerfile(project)
        const { stages, image } = readImage(project, shipped)
        return stages.flatMap((stage) => layerProblems(stage, image)).map((problem) => `${shipped}: ${problem}`)
      },
      'в контекст сборки попадает ровно то, что копируется'() {
        const shipped = appDockerfile(project)
        const file = [`${shipped}.dockerignore`, '.dockerignore'].find((name) => project.exists(name))
        if (file === undefined) return [`${shipped}.dockerignore: файла нет — в контекст уедут .git и node_modules`]
        const lines = project
          .text(file)
          .split('\n')
          .map((line) => line.trim())
        const rules = lines.filter((line) => line !== '' && !line.startsWith('#'))
        if (rules[0] !== '*') return [`${file}: первым правилом нужна * — иначе в контекст уедут .git и node_modules`]
        const admitted = rules.filter((rule) => rule.startsWith('!')).map((rule) => rule.slice(1).replace(/\/$/u, ''))
        const needed = readImage(project, shipped).stages.flatMap((stage) =>
          copies(stage)
            .filter(({ from }) => from === undefined)
            .flatMap(({ sources }) => sources),
        )
        return [
          ...difference(needed, admitted).map((path) => `${file}: нет !${path} — COPY не найдёт файл`),
          ...difference(admitted, needed).map((path) => `${file}: !${path} больше никто не копирует`),
          ...needed
            .filter((path) => path !== '.output' && !path.startsWith('node_modules/') && !project.exists(path))
            .map((path) => `${shipped}: COPY ${path} — такого файла в репозитории нет`),
        ]
      },
    }
  },
)
