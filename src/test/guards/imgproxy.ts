import { readEnvTest } from '../env.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'

const VALUES = 'deploy/values-imgproxy.yaml'
const LANE = 'lanes/imgproxy.yaml'
const SERVICE = 'services/imgproxy/Dockerfile'
const IMAGE = /^ghcr\.io\/imgproxy\/imgproxy:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/u

/* Своё у прода и у дорожки: адреса, доступы, число воркеров. */
const OWN_KEYS =
  /^(?:AWS_\w+|IMGPROXY_(?:KEY|SALT|WORKERS|USE_S3|S3_\w+|ALLOWED_SOURCES|ALLOW_PRIVATE_SOURCE_ADDRESSES))$/u
/* Поворот по EXIF, срез метаданных и размеры результата в заголовках ответа. */
const REQUIRED_FLAGS = ['IMGPROXY_AUTO_ROTATE', 'IMGPROXY_STRIP_METADATA', 'IMGPROXY_ENABLE_DEBUG_HEADERS']
/* Снимок iPhone в 48 Мп: 8064 × 6048. */
const LARGEST_PHOTO_PIXELS = 8064 * 6048
/* Худшая скорость, с которой хранилище отдаёт файл. */
const STORAGE_BYTES_PER_S = 5_000_000

interface Container {
  image: string
  env: Record<string, string>
}

const documents = (project: Checkout): unknown[] => [project.yaml(LANE)].flat()

function laneContainers(project: Checkout): Container[] {
  const containers = documents(project)
    .flatMap((document) => list(at(document, 'spec.template.spec.containers')))
    .filter((container) => textAt(container, 'image').startsWith('ghcr.io/imgproxy/'))
    .map((container) => ({
      image: textAt(container, 'image'),
      env: Object.fromEntries(
        list(at(container, 'env')).map((entry) => [textAt(entry, 'name'), String(at(entry, 'value'))]),
      ),
    }))
  if (containers.length === 0) throw new Error(`${LANE}: нет контейнера ghcr.io/imgproxy/imgproxy`)
  return containers
}

function prodEnv(project: Checkout): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record(at(project.yaml(VALUES), 'env'))).map(([key, value]) => [key, String(value)]),
  )
}

export interface ImgproxyOptions {
  /** Сколько клиент в приложении ждёт ответа imgproxy. */
  clientTimeoutMs: number
  /** Самый большой файл, который приложение принимает. */
  maxFileBytes: number
  /** Адрес, с которого imgproxy читает в проде: `https://my-app.example.com/` или `s3://my-app/`. */
  prodSource: string
  /** То же для дорожки. */
  laneSource?: string
}

/**
 * imgproxy в проде и в дорожке один и тот же: на расхождении зелёные тесты ничего не значат. Сроки и потолки — одна цепочка в трёх местах:
 * сервис, его под и клиент в приложении.
 */
export const imgproxyGuard = defineGuard(
  'imgproxy',
  (project, { clientTimeoutMs, maxFileBytes, prodSource, laneSource }: ImgproxyOptions) => {
    function limit(name: string): number {
      const value = Number(prodEnv(project)[name])
      if (!(value > 0)) throw new Error(`${VALUES}: нет ${name} — умолчание меняется от версии к версии`)
      return value
    }
    return {
      'образ закреплён тегом и digest, у дорожки тот же'() {
        const image = /^FROM\s+(?<image>\S+)/mu.exec(project.text(SERVICE))?.groups?.image ?? ''
        if (!IMAGE.test(image))
          return [`${SERVICE}: FROM ${image} — нужен вид ghcr.io/imgproxy/imgproxy:vX.Y.Z@sha256:…`]
        return laneContainers(project)
          .filter((container) => container.image !== image)
          .map((container) => `${LANE}: ${container.image}, а в ${SERVICE} ${image}`)
      },
      'настройки дорожки те же, что в проде'() {
        const prod = prodEnv(project)
        return laneContainers(project).flatMap(({ env }) =>
          [...new Set([...Object.keys(prod), ...Object.keys(env)])]
            .filter((key) => !OWN_KEYS.test(key) && prod[key] !== env[key])
            .map((key) => `${LANE}: ${key} = ${env[key] ?? 'не задан'}, а в проде ${prod[key] ?? 'не задан'}`),
        )
      },
      'фото поворачивается по EXIF и теряет метаданные'() {
        const prod = prodEnv(project)
        return REQUIRED_FLAGS.filter((key) => prod[key] !== 'true').map((key) => `${VALUES}: ${key}: 'true'`)
      },
      'потолки пропускают всё, что принимает приложение'() {
        /* На превышении imgproxy отвечает той же ошибкой, что и на битый файл. */
        const size = limit('IMGPROXY_MAX_SRC_FILE_SIZE')
        const problems: string[] = []
        if (size < maxFileBytes) {
          problems.push(
            `${VALUES}: IMGPROXY_MAX_SRC_FILE_SIZE ${size}, а приложение принимает файлы до ${maxFileBytes}`,
          )
        }
        if (limit('IMGPROXY_MAX_SRC_RESOLUTION') * 1_000_000 < LARGEST_PHOTO_PIXELS) {
          problems.push(`${VALUES}: IMGPROXY_MAX_SRC_RESOLUTION меньше 49 — снимок iPhone в 48 Мп не пройдёт`)
        }
        if (limit('IMGPROXY_DOWNLOAD_TIMEOUT') * STORAGE_BYTES_PER_S < size) {
          problems.push(`${VALUES}: за IMGPROXY_DOWNLOAD_TIMEOUT файл предельного размера не скачается`)
        }
        return problems
      },
      'сроки вложены: скачивание < обработка < клиент < грейс пода'() {
        const download = limit('IMGPROXY_DOWNLOAD_TIMEOUT')
        const total = limit('IMGPROXY_TIMEOUT')
        const stop = limit('IMGPROXY_GRACEFUL_STOP_TIMEOUT')
        const grace = Number(at(project.yaml(VALUES), 'app.terminationGracePeriodSeconds') ?? 30)
        const client = clientTimeoutMs / 1000
        const rules: [holds: boolean, problem: string][] = [
          [download < total, `скачивание ${download} с не меньше всей обработки ${total} с`],
          /* Иначе клиент повторит запрос, который воркер ещё считает. */
          [total < client, `клиент ждёт ${client} с, а обработка идёт до ${total} с`],
          [client < grace, `грейс пода ${grace} с не вмещает запрос клиента ${client} с`],
          [stop >= total * 2, `IMGPROXY_GRACEFUL_STOP_TIMEOUT ${stop} с меньше двух обработок по ${total} с`],
          [grace >= stop, `грейс пода ${grace} с меньше IMGPROXY_GRACEFUL_STOP_TIMEOUT ${stop} с`],
        ]
        return rules.filter(([holds]) => !holds).map(([, problem]) => `${VALUES}: ${problem}`)
      },
      'прод читает только свой бакет, дорожка — не его'() {
        const prod = prodEnv(project)
        const problems: string[] = []
        if (prod.IMGPROXY_ALLOWED_SOURCES !== prodSource)
          problems.push(`${VALUES}: IMGPROXY_ALLOWED_SOURCES: ${prodSource}`)
        const isHttp = /^https?:/u.test(prodSource)
        if (isHttp && !/^https?:\/\/[^/@*]+\//u.test(prodSource)) {
          problems.push(
            `prodSource: ${prodSource} — нужен один хост и косая после него, иначе приставке подойдёт и чужой`,
          )
        }
        /* Адрес DigitalOcean Spaces изнутри VPC — частный: с запретом imgproxy отвечает 404 на каждое фото. Периметр держат источник и запрет
           редиректов: список источников на них не распространяется. У `s3://` адрес не проверяется, и запрет ничему не мешает. */
        const perimeter: [key: string, value: string, why: string][] = isHttp
          ? [
              [
                'IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES',
                'true',
                'изнутри кластера адрес бакета частный, фото не прочитаются',
              ],
              ['IMGPROXY_MAX_REDIRECTS', '0', 'иначе редирект уведёт imgproxy в сеть кластера'],
            ]
          : [['IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES', 'false', 'иначе через imgproxy видна сеть кластера']]
        for (const [key, value, why] of perimeter) {
          if (prod[key] !== value) problems.push(`${VALUES}: ${key}: '${value}' — ${why}`)
        }
        for (const { env } of laneContainers(project)) {
          const sources = env.IMGPROXY_ALLOWED_SOURCES?.split(',') ?? []
          /* Источник — приставка адреса: `https://` пустил бы и к проду. */
          if (sources.length === 0 || sources.some((source) => prodSource.startsWith(source))) {
            problems.push(`${LANE}: IMGPROXY_ALLOWED_SOURCES — только бакеты дорожки, без ${prodSource}`)
          }
          if (laneSource !== undefined && !sources.includes(laneSource)) {
            problems.push(`${LANE}: в IMGPROXY_ALLOWED_SOURCES нет ${laneSource}`)
          }
        }
        return problems
      },
      'ключи подписи: у дорожки из .env.test, у прода только в секрете'() {
        const test = readEnvTest(project.root)
        const problems: string[] = []
        for (const name of ['IMGPROXY_KEY', 'IMGPROXY_SALT']) {
          const value = test[`NUXT_${name}`] ?? ''
          /* `Buffer.from(…, 'hex')` молча обрывает ключ на первом чужом символе, и подпись не сходится. */
          if (!/^(?:[0-9a-f]{2})+$/iu.test(value)) {
            problems.push(`.env.test: NUXT_${name} — нужна строка hex`)
          } else if (laneContainers(project).some(({ env }) => env[name] !== value)) {
            problems.push(`${LANE}: ${name} не равен NUXT_${name} из .env.test`)
          }
          if (name in prodEnv(project)) problems.push(`${VALUES}: ${name} — место ключа прода в секрете пода`)
        }
        if (at(project.yaml(VALUES), 'app.useSecret') !== true) problems.push(`${VALUES}: app.useSecret: true`)
        return problems
      },
      'адрес в .env.test — сервис дорожки'() {
        const service = documents(project).find((document) => at(document, 'kind') === 'Service')
        const port = String(at(list(at(service, 'spec.ports'))[0], 'port'))
        const url = `http://${textAt(service, 'metadata.name')}:${port}`
        return readEnvTest(project.root).NUXT_IMGPROXY_URL === url ? [] : [`.env.test: NUXT_IMGPROXY_URL=${url}`]
      },
    }
  },
)
