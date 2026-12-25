/* ОБХОД: каждая роль × каждая ручка × своя и чужая запись. Ответу не верим на слово: что запрос сделал, говорит журнал базы, и после каждой
   записи всё возвращается. Поэтому запросы настоящие, а порядок ролей ничего не меняет. */
import { type Fields, isFields } from '../../errors/fields.ts'
import {
  type Answer,
  contentOf,
  findBody,
  isWellFormed,
  knownFields,
  knownFilters,
  type Leaf,
  leavesOf,
  refusalOf,
  withValue,
  writtenFields,
} from './body.ts'
import type { Change, Journal } from './journal.ts'
import {
  type AccessRecords,
  createRecords,
  type Foreign,
  foreignOf,
  isDistinct,
  nowhere,
  type Records,
  word,
} from './records.ts'
import { type ApiRoute, CATCH_ALL, closest, keyOf, PATH_PARAMETER, routeEntries } from './routes.ts'
import type { AccessTableOptions } from './table.ts'

export const GUEST = 'guest'

interface Target {
  address: string
  body: unknown
}

/** Запрос к ручке, в котором всё своё или что-то одно чужое. */
export interface Shot extends Target {
  /** Что в нём чужого. */
  foreign: readonly Foreign[]
  /** То же словами; у запроса про своё — пусто. */
  title: string
  /** Поле, в котором стоит чужое. */
  field?: string
  isFile?: boolean
  /** Тот же запрос о записи, которой нет. */
  nothing?: Target
}

export interface Endpoint extends ApiRoute {
  shots: readonly [own: Shot, ...rest: Shot[]]
  /** Поля, похожие на id или файл, но не описанные. */
  undescribed: readonly string[]
  /** Чем ответила на лучший из запросов, если годного к ней не нашлось: кого она пускает, видно всё равно. */
  refusal?: string
}

interface Problem {
  text: string
  /** Поле тела с чужим значением или личное поле; у самой записи — нет. */
  field: string | undefined
}

export interface Result {
  endpoint: Endpoint
  shot: Shot
  role: string
  status: number
  /** Пустила ли; `undefined` — сказать нельзя: отказала не о праве или ответила, как о записи, которой нет. */
  isOpen: boolean | undefined
  /** Чужие записи и личные поля чужих людей в ответе. */
  seen: readonly string[]
  problems: Problem[]
}

/** Признак кнопки из ответа: кому он пришёл, у какой записи и видна ли кнопка. */
interface Flag {
  role: string
  name: string
  id: string
  isShown: boolean
}

export interface Walk {
  results: readonly Result[]
  /** Ручка → почему её не проверили. */
  missed: ReadonlyMap<string, string>
  flags: readonly Flag[]
}

/* Отчёт на занятой машине собирается секунды; кто молчит дольше, тот не отвечает вовсе или шлёт поток. */
const TIMEOUT_MS = 20_000
const READERS = 16
/* 404 — тоже о праве: чужую запись «не нашли». */
const REFUSED = new Set([401, 403, 404])
/* Колонка называется иначе, чем поле, в котором приходит адрес файла. */
const FILE_FIELDS = ['url', 'fileUrl', 'image', 'imageUrl', 'avatar', 'avatarUrl', 'photo', 'photoUrl', 'file', 'key']

const isReading = ({ method }: ApiRoute): boolean => method === 'GET'

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

async function inParallel<Item>(items: readonly Item[], run: (item: Item) => Promise<void>): Promise<void> {
  const queue = items.values()
  await Promise.all(
    Array.from({ length: READERS }, async () => {
      for (const item of queue) await run(item)
    }),
  )
}

function describeChange({ table, before, after }: Change): string {
  if (before === null) return `добавила строку в ${table}`
  if (after === null) return `удалила строку из ${table}`
  const columns = Object.keys(after).filter((name) => !Bun.deepEquals(before[name], after[name]))
  return `изменила ${table} (${columns.join(', ') || 'тем же значением'})`
}

/** Чем кончился запрос: ответ и всё, что он сделал с базой. */
interface Outcome {
  answer: Answer
  changes: readonly Change[]
}

const didOf = ({ answer, changes }: Outcome): string => [answer.status, ...changes.map(describeChange)].join()

function flagsOf(role: string, json: unknown): Flag[] {
  if (!isFields(json)) return []
  return Object.entries(json).flatMap(([name, value]) =>
    typeof value === 'boolean' && /^can\p{Lu}/u.test(name) && 'id' in json
      ? [{ role, name, id: String(json.id), isShown: value }]
      : flagsOf(role, value),
  )
}

interface Parameter {
  name: string
  records: AccessRecords
}

/** Запросы, в адресе которых всё своё; каждая запись по очереди чужая; чужие все сразу. */
function addressShots({ route }: ApiRoute, params: readonly Parameter[], body: unknown) {
  const replacements = params.map(({ name, records }) =>
    foreignOf(records).map((foreign) => ({
      ...foreign,
      title: `${params.length > 1 ? `${name}=` : ''}${word(foreign.label)}`,
    })),
  )
  const whole = replacements.map((foreign) => foreign.find(({ label }) => label === 'foreign'))
  const shotOf = (chosen: readonly (typeof whole)[number][]): Shot => {
    const foreign = chosen.filter((replacement) => replacement !== undefined)
    const address = (change: (id: string) => string): string => {
      const ids = params.map(({ records }, index) => (chosen[index] ? change(chosen[index].value) : records.own!))
      return route.replaceAll(PATH_PARAMETER, () => encodeURIComponent(ids.shift()!))
    }
    return {
      foreign,
      title: foreign.map(({ title }) => title).join(' + '),
      address: address((id) => id),
      body,
      ...(foreign.length > 0 && { nothing: { address: address(nowhere), body } }),
    }
  }
  const single = replacements.flatMap((foreign, index) =>
    foreign.map((replacement) => shotOf(params.map((_, at) => (at === index ? replacement : undefined)))),
  )
  return { own: shotOf([]), rest: params.length > 1 ? [...single, shotOf(whole)] : single }
}

/** Поле и тело, в котором ручка приняла его со своим значением. */
interface Place extends Leaf {
  body: unknown
}

interface Places {
  places: readonly Place[]
  /** Поля, для которых своего значения не нашлось. */
  unclear: readonly string[]
}

/** Все запросы к ручке. */
function endpointOf(
  route: ApiRoute,
  params: readonly Parameter[],
  body: unknown,
  { places, unclear }: Places,
  records: Records,
): Endpoint {
  const { own, rest } = addressShots(route, params, body)
  const undescribed = new Set(unclear)
  const fields = places.flatMap((place): Shot[] => {
    const field = place.path.filter((part) => typeof part === 'string').join('.')
    const found = records.foreignOf(place)
    if (found === undefined) undescribed.add(field)
    const put = (id: string): unknown =>
      withValue(place.body, place.path, typeof place.value === 'number' ? Number(id) : id)
    /* Кого роль видит, скажет сам ответ: в параметрах чтения старшие ничего не добавят. */
    const labelled = found?.records.filter(({ label }) => !isReading(route) || label === 'foreign') ?? []
    return labelled.map((foreign) => ({
      foreign: [foreign],
      title: `${field}=${word(foreign.label)}`,
      address: own.address,
      body: put(foreign.value),
      field,
      isFile: found!.isFile,
      nothing: { address: own.address, body: put(nowhere(foreign.value)) },
    }))
  })
  return { ...route, shots: [own, ...rest, ...fields], undescribed: [...undescribed] }
}

export async function walk(options: AccessTableOptions, routes: readonly ApiRoute[], journal: Journal): Promise<Walk> {
  const { host, people, personal = {}, bodies = {}, skip = {} } = options
  const records = createRecords(options.records, options.files)
  const roles = Object.keys(people)
  const everyone = Object.values(people).map(({ id }) => id)

  const missing = await journal.missing([...everyone, ...records.ids])
  if (missing.length > 0) {
    throw new Error(`В базе нет ${missing.join(', ')}: отказ на запись, которой нет, ничего бы не доказал`)
  }
  /* Под какими именами чужое можно прислать: столбец, вид записи и их списки. */
  const columns = await journal.names()
  const kinds = Object.keys(options.records).flatMap((kind) => [kind, `${kind}s`, `${kind}Id`, `${kind}Ids`])
  const lists = columns.filter((name) => name.endsWith('Id')).map((name) => `${name}s`)
  const names = [...new Set([...columns, ...lists, ...kinds, ...FILE_FIELDS])]
  const foreignFields = names.flatMap((name) => {
    const { isFile, records: [foreign] = [] } = records.foreignOf({ path: [name], value: '' }) ?? {}
    return foreign === undefined ? [] : [{ path: [name] as [string], value: foreign.value, isFile }]
  })
  const filters = foreignFields.flatMap(({ path, value, isFile }) => (isFile ? [] : [{ path, value: nowhere(value) }]))
  const planted = await journal.plant(
    Object.keys(personal),
    everyone,
    records.marks.map(({ value }) => value),
  )
  const absent = Object.keys(personal).filter((name) => !planted.some(({ field }) => field === name))
  if (absent.length > 0) throw new Error(`personal: у людей в базе нет ${absent.join(', ')}`)
  await journal.keep()

  async function call(role: string, method: string, { address, body }: Target): Promise<Answer> {
    const headers = new Headers({ origin: host, cookie: people[role]?.cookie ?? '' })
    const url = new URL(host + address)
    const init: RequestInit = { method, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) }
    if (method === 'GET') {
      for (const [name, value] of Object.entries(body as Fields)) {
        for (const item of [value].flat()) url.searchParams.append(name, String(item))
      }
    } else if (body instanceof FormData) {
      init.body = body
    } else {
      headers.set('content-type', 'application/json')
      init.body = JSON.stringify(body)
    }
    try {
      const response = await fetch(url, init)
      const text = await response.text()
      return { status: response.status, text: `${response.headers.get('location') ?? ''}${text}`, json: parsed(text) }
    } catch {
      return { status: 0, text: '', json: undefined }
    }
  }
  /** Шлёт запрос и возвращает базу к прежнему. Чтения идут разом, и чью строку записало какое, не понять. */
  async function send(role: string, route: ApiRoute, target: Target): Promise<Outcome> {
    const answer = await call(role, route.method, target)
    return { answer, changes: isReading(route) ? [] : await journal.take() }
  }

  /** Вышло ли с чужими записями не то же, что с теми, которых нет. Иначе ручка или закрыта, или ей нечего показать. */
  async function isTelling(role: string, endpoint: Endpoint, shot: Shot, outcome: Outcome): Promise<boolean> {
    const ids = shot.foreign.map(({ value }) => value)
    const contentOfNothing = ({ answer }: Outcome): string => contentOf(answer, ids.map(nowhere))
    const nothing = await send(role, endpoint, shot.nothing!)
    if (didOf(outcome) !== didOf(nothing)) return true
    /* Ссылка на загрузку в каталог записи: выписали, не посмотрев, чья она и есть ли. */
    if (ids.some((id) => outcome.answer.text.includes(`/${id}/`))) return true
    if (contentOf(outcome.answer, ids) === contentOfNothing(nothing)) return false
    /* Ответ, который каждый раз новый, сравнивать не с чем. */
    return contentOfNothing(await send(role, endpoint, shot.nothing!)) === contentOfNothing(nothing)
  }

  /** Поля, без которых ручка обходится, но которые знает. */
  async function optionalOf(role: string, route: ApiRoute, { address, body }: Target, answer: Answer): Promise<Places> {
    if (!isFields(body) || Array.isArray(body) || body instanceof FormData) return { places: [], unclear: [] }
    const ask = async (candidate: unknown): Promise<Answer> =>
      (await send(role, route, { address, body: candidate })).answer
    const inBody = (leaf: Leaf): Place => ({ ...leaf, body })
    if (isReading(route)) return { places: (await knownFilters(ask, body, answer, filters)).map(inBody), unclear: [] }

    const places: Place[] = []
    const unclear: string[] = []
    const known = await knownFields(ask, body, names)
    for (const name of known) {
      const about = records.foreignOf({ path: [name], value: '' })
      if (about?.records.length === 0) continue
      /* Сначала своё, которое схема примет: иначе её отказ виду значения сошёл бы за отказ чужому. */
      const found = await findBody(ask, records.ownOf, [], { ...body, [name]: {} })
      const leaves = leavesOf(Reflect.get(found.body as Fields, name), [name])
      if (isWellFormed(found.answer)) places.push(...leaves.map((leaf) => ({ ...leaf, body: found.body })))
      else unclear.push(name)
    }

    const silent = foreignFields.filter(({ path: [name], value }) => !known.includes(name) && isDistinct(value))
    const written = await writtenFields(
      async (candidate) => {
        const outcome = await send(role, route, { address, body: candidate })
        return { answer: outcome.answer, written: JSON.stringify(outcome.changes.map(({ after }) => after)) }
      },
      body,
      silent,
    )
    return { places: [...places, ...written.map(inBody)], unclear }
  }

  /** Готовит запросы к ручке: ищет тело, с которым к своей записи пустят хоть кого-то. Строка — почему её и звать незачем. */
  async function prepare(route: ApiRoute): Promise<Endpoint | string> {
    const params = [...route.route.matchAll(PATH_PARAMETER)].map(({ index, groups }) => {
      const [path, name] = [route.route.slice(0, index), groups?.name ?? '']
      return { path, name, records: records.ofParameter(path, name) ?? {} }
    })
    const unknown = params.find((param) => param.records.own === undefined)
    if (unknown) return `запись не описана: ${unknown.path}:${unknown.name}`

    const { address } = addressShots(route, params, undefined).own
    let body: unknown = bodies[keyOf(route)] ?? {}
    let refusal: Answer | undefined
    for (const role of roles) {
      const ask = async (candidate: unknown): Promise<Answer> =>
        (await send(role, route, { address, body: candidate })).answer
      const found =
        body instanceof FormData ? { body, answer: await ask(body) } : await findBody(ask, records.ownOf, names, body)
      ;({ body } = found)
      const { status } = found.answer
      if (status === 0) return `не ответила за ${TIMEOUT_MS / 1000} с`
      if (status < 400) {
        const { places, unclear } = await optionalOf(role, route, { address, body }, found.answer)
        const own = body instanceof FormData ? [] : leavesOf(body).map((leaf) => ({ ...leaf, body }))
        return endpointOf(route, params, body, { places: [...own, ...places], unclear }, records)
      }
      if (refusal === undefined || !REFUSED.has(status)) refusal = found.answer
    }
    /* Отказ одинаков для своего и чужого значения, поэтому о полях он ничего не скажет. */
    return { ...endpointOf(route, params, body, { places: [], unclear: [] }, records), refusal: refusalOf(refusal!) }
  }

  const flags: Flag[] = []

  async function fire(endpoint: Endpoint, shot: Shot, role: string): Promise<Result> {
    const outcome = await send(role, endpoint, shot)
    const { status, text, json } = outcome.answer
    const isAnswered = status > 0 && status < 400
    const me = people[role]
    const writes = new Set(me?.writes)
    const visible = new Set([...(me?.reads ?? []), ...writes])
    /* Сам себе человек не чужой, даже если у его записи есть ярлык. */
    const marks = records.marks.filter(({ value }) => value !== me?.id)
    const foreign = shot.foreign.filter(({ value }) => value !== me?.id)
    const isForeign = (label: string): boolean => foreign.some((record) => record.label === label)
    /* Отдать своё старшему — не то же, что менять старшего: назвать его в теле можно. Чужого нельзя и назвать. */
    const isReference = shot.field !== undefined && !shot.isFile && !isForeign('foreign')

    /* Чья это строка, видно по прежней. Новая строка о том, кого запрос не называл, — уведомление ему, а не правка его записи. */
    const touched = outcome.changes.flatMap((change) => {
      const [before, after] = [JSON.stringify(change.before), JSON.stringify(change.after)]
      return marks
        .filter(({ token, label }) => token.test(before) || (isForeign(label) && !isReference && token.test(after)))
        .map(({ label }) => ({ label, what: describeChange(change) }))
    })
    const trace = touched.find(({ label }) => isForeign(label))

    /* Nobody has got in here, so a 404 may as well be about a file the stand does not have. */
    const isVague = status === 404 && endpoint.refusal !== undefined
    /* Со своим значением в том же поле это тело проходило: отказали именно чужому. */
    const isRefused = REFUSED.has(status) || (shot.field !== undefined && status >= 400 && status < 500)
    let isOpen: boolean | undefined = isRefused && !isVague ? false : undefined
    if (trace) isOpen = true
    else if (isAnswered) {
      const isCertain = foreign.length === 0 || shot.isFile
      if (isCertain || (await isTelling(role, endpoint, shot, outcome))) isOpen = true
    }

    const problems = new Map<string, Problem>()
    const report = (what: string, field = shot.field): void => {
      problems.set(what, { text: what, field })
    }
    const late = isAnswered ? '' : `ответила ${status}, но `
    if (shot.isFile) {
      if (trace) report(`${late}записала адрес чужого файла: ${trace.what}`)
      else if (isAnswered) report(`приняла адрес чужого файла (${status}), в базе его нет`)
    } else {
      for (const { label, what } of touched) {
        if (!writes.has(label)) report(`${late}${what}${isForeign(label) ? '' : `: ${word(label)}`}`)
      }
      const permitted = isReading(endpoint) ? visible : writes
      if (isOpen && !isReference && problems.size === 0 && foreign.some(({ label }) => !permitted.has(label))) {
        report(`пустила: ${status}`)
      }
    }

    const seen = new Set<string>()
    if (isAnswered) {
      const request = JSON.stringify([shot.address, shot.body])
      const isClean = problems.size === 0
      for (const { token, label } of marks) {
        if (!token.test(text) || token.test(request)) continue
        if (foreign.length === 0) seen.add(word(label))
        if (isClean && !visible.has(label)) report(`в ответе ${word(label)}`)
      }
      for (const { field, person, value } of planted) {
        if (person === me?.id || !text.includes(value)) continue
        seen.add(field)
        if (!personal[field]!.includes(role)) report(`в ответе ${field} другого человека`, field)
      }
      if (isReading(endpoint)) flags.push(...flagsOf(role, json))
    }
    return { endpoint, shot, role, status, isOpen, seen: [...seen], problems: [...problems.values()] }
  }

  const results: Result[] = []
  /** Одна роль на одной ручке: чужое в полях имеет смысл слать, только если к своей записи пустили. */
  async function visit(endpoint: Endpoint, role: string): Promise<void> {
    let isLetIn: boolean | undefined
    for (const shot of endpoint.shots) {
      if (shot.field !== undefined && !isLetIn) continue
      let result = await fire(endpoint, shot, role)
      /* Находка обязана повториться: запись, опоздавшая от прошлого запроса, второй раз не придёт. */
      if (result.problems.length > 0) result = await fire(endpoint, shot, role)
      results.push(result)
      if (shot.foreign.length === 0) isLetIn = result.isOpen
    }
  }

  const missed = new Map<string, string>()
  const skipped = routeEntries('skip', Object.keys(skip), routes)
  async function visitAll(route: ApiRoute): Promise<void> {
    const reason = skip[closest(skipped, route)?.key ?? '']
    const isVague = route.method === '*' || CATCH_ALL.test(route.route)
    const endpoint =
      reason ?? (isVague ? 'отвечает за многих: назовите в bodies те, что проверить' : await prepare(route))
    if (typeof endpoint === 'string') missed.set(keyOf(route), endpoint)
    else for (const role of [GUEST, ...roles]) await visit(endpoint, role)
  }

  await inParallel(routes.filter(isReading), visitAll)
  await journal.take()
  /* По одной: всё, что появилось в журнале, записал этот запрос. */
  for (const route of routes.filter((candidate) => !isReading(candidate))) await visitAll(route)

  /* Отвечают как гостю — значит, не вошла, и таблица о ней ничего бы не доказала. */
  const statusesOf = (role: string): string =>
    results
      .filter((result) => result.role === role && result.shot.foreign.length === 0)
      .map(({ endpoint, status }) => `${keyOf(endpoint)} ${status}`)
      .toSorted()
      .join()
  const stranger = roles.find((role) => statusesOf(role) === statusesOf(GUEST))
  if (stranger !== undefined) throw new Error(`people: «${stranger}» для сервера — гость, его cookie не подошла`)
  return { results, missed, flags }
}
