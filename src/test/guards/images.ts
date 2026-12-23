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

/** Версия, которой Bun обязан соответствовать везде: та, что в первом образе. */
function bunVersion(project: Checkout): string {
  const [first] = bunImages(project)
  if (first === undefined) throw new Error('не найдено ни одного FROM oven/bun — проверять нечего')
  return first.version
}

/**
 * Один Bun в образах, раннере дорожки и CI. Плавающий тег менял бы рантайм прода от пересборки, а разные версии — значит, что тесты идут не
 * на том, что работает в проде. Содержимое digest по тексту не проверить: его сверяет `RUN test "$(bun --version)"` при сборке.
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
        /* Без входа шаблон и setup-bun ставят последний Bun. */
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

/** Стадии файла и его образ: `docker build` без цели собирает последнюю стадию. */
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

/** CMD как список слов; оболочечная форма и пропажа — `undefined`. */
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
  /* Простой соединений задаёт stack.server.idleTimeoutSeconds, переменную никто не читает. */
  const dead = instructions.filter((instruction) => instruction.includes('NITRO_BUN_IDLE_TIMEOUT'))
  return [
    ...missing.map((directive) => `в образе нет «${directive}»`),
    ...dead.map((directive) => `«${directive}» ничего не делает — уберите`),
  ]
}

/* Каждый слой, который кладёт split-output, обязан приехать в образ ровно один раз. */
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

/** Пакеты, без которых образ собирается, но в проде не работает: `['ffmpeg']`. */
export interface DockerfilesOptions {
  packages?: readonly string[]
}

/**
 * `Dockerfile` собирает приложение внутри, `Dockerfile.host` упаковывает готовый `.output`, а прод у них один. Правка только в одном файле
 * сделала бы поведение пода зависимым от режима сборки: так из образа пропадают системные пакеты. Проекту без режима `host` второй файл
 * не нужен.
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
        /* Оболочка заняла бы PID 1 и съела SIGTERM: дренаж не начался бы. Схему меняет Job выкатки, а не стартующий под. */
        return files().flatMap((file) => {
          const command = commandOf(readImage(project, file).image)
          const isServer =
            command?.[0] === 'bun' && command.includes('server/index.mjs') && !/migrat/iu.test(command.join(' '))
          return isServer ? [] : [`${file}: CMD должен быть ["bun", "--bun", "run", "server/index.mjs"]`]
        })
      },
      'владельца файлов задаёт COPY'() {
        /* `chown -R` отдельной строкой удваивает слой образа. */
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
