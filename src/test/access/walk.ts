/* WALK: every role × every route × own and another's record. The response is not taken at its word: what the request did is told by the
   database log, and after each write everything is restored. So the requests are real, and the order of roles changes nothing. */
import { type Fields, isFields } from '../../errors/fields.ts'
import {
  type Answer,
  contentOf,
  findBody,
  isRaw,
  isWellFormed,
  knownFields,
  knownFilters,
  type Leaf,
  leavesOf,
  namedIn,
  refusalOf,
  withValue,
  writtenFields,
} from './body.ts'
import type { Change, Journal } from './journal.ts'
import { openParts } from './parts.ts'
import {
  type AccessRecords,
  createRecords,
  type Foreign,
  foreignOf,
  isDistinct,
  nowhere,
  type Records,
  recordsOf,
} from './records.ts'
import { type ApiRoute, CATCH_ALL, closest, keyOf, PATH_PARAMETER, routeEntries } from './routes.ts'
import { createSecrets } from './secrets.ts'
import type { AccessTableOptions } from './table.ts'

export const GUEST = 'guest'
/* Stands for the caller's id in a request that names oneself. */
const SELF = '__self__'

interface Target {
  address: string
  body: unknown
}

/** A request to a route in which everything is the caller's own, or one thing is another's. */
export interface Shot extends Target {
  /** What in it is another's. */
  foreign: readonly Foreign[]
  /** The same in words; empty for a request about one's own. */
  title: string
  /** The field that holds another's value. */
  field?: string
  isFile?: boolean
  /** The same request about a record that does not exist. */
  nothing?: Target
  /** The button whose fields the request carries. */
  button?: string
  /** It names the caller: the address and the body hold `SELF` for their id. */
  isSelf?: boolean
}

export interface Endpoint extends ApiRoute {
  shots: readonly [own: Shot, ...rest: Shot[]]
  /** Fields that look like an id or a file but are not described. */
  undescribed: readonly string[]
  /** What the endpoint answered to the best of the requests if no suitable request was found for it: whom it
   * lets in is visible anyway. */
  refusal?: string
  /** The own records of the path: nothing strange about them here, whatever label they carry elsewhere. */
  ownIds: readonly string[]
}

interface Problem {
  text: string
  /** The body field with another's value, the personal field, the secret column or the button; none for the record itself. */
  field: string | undefined
  /** Whose records it is about: a permit has to name each. */
  labels: readonly string[]
  /** A secret column: the finding is about the endpoint, whichever request to it showed it. */
  isSecret?: boolean
}

export interface Result {
  endpoint: Endpoint
  shot: Shot
  role: string
  status: number
  /** Whether it let the caller in; `undefined` means it can't be told: the refusal wasn't about rights,
   * or it answered as for a nonexistent record. */
  isOpen: boolean | undefined
  /** Others' records and other people's personal fields in the response. */
  seen: readonly string[]
  problems: Problem[]
}

/** A button flag from a response: who received it, on which record, and whether the button is shown. */
interface Flag {
  role: string
  name: string
  id: string
  isShown: boolean
}

export interface Walk {
  results: readonly Result[]
  /** Endpoint → why it was not checked. */
  missed: ReadonlyMap<string, string>
  flags: readonly Flag[]
  /** `button id`: the record already holds what the button's body sets, so the requests about it prove nothing about the button. */
  settled: ReadonlySet<string>
  /** Secret columns no record of which any answer has shown. */
  unseen: readonly string[]
}

/* A report takes seconds to build on a busy machine; whoever is silent longer either does not answer at
   all or is sending a stream. */
const TIMEOUT_MS = 20_000
const READERS = 16
/* The content types whose bodies say the same thing twice. */
const TEXTUAL = /^text\/|[/+]json\b/u
/* 404 is about permission too: someone else's record was "not found". */
const REFUSED = new Set([401, 403, 404])
/* The column is named differently from the field that carries the file address. */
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
  if (before === null) return `added a row to ${table}`
  if (after === null) return `deleted a row from ${table}`
  const columns = Object.keys(after).filter((name) => !Bun.deepEquals(before[name], after[name]))
  return `changed ${table} (${columns.join(', ') || 'same values'})`
}

/** How the request ended: the answer and everything it did to the database. */
interface Outcome {
  answer: Answer
  changes: readonly Change[]
}

/* Rows of one statement come in the order they happen to lie in. */
const didOf = ({ answer, changes }: Outcome): string =>
  [answer.status, ...changes.map(describeChange).toSorted()].join()

/** The `value`s of a list in the shape of the library's select; anything else has none. */
const optionsOf = (json: unknown): string[] =>
  Array.isArray(json)
    ? json.flatMap((item: unknown) =>
        isFields(item) && 'label' in item && 'value' in item ? [String(item.value)] : [],
      )
    : []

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

/** Requests with only one's own in the address; each record in turn is another's; all are another's together. */
function addressShots({ route }: ApiRoute, params: readonly Parameter[], body: unknown) {
  const replacements = params.map(({ name, records }) =>
    foreignOf(records).map((foreign) => ({
      ...foreign,
      title: `${params.length > 1 ? `${name}=` : ''}${foreign.label}`,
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
  /* With one parameter to swap, "all foreign" is a single shot once more, and with none it is the own one. */
  return { own: shotOf([]), rest: whole.filter(Boolean).length > 1 ? [...single, shotOf(whole)] : single }
}

/** A field and the body in which the endpoint accepted it with one's own value. */
interface Place extends Leaf {
  body: unknown
}

interface Places {
  places: readonly Place[]
  /** Fields for which no own value was found. */
  unclear: readonly string[]
}

/** All requests to the endpoint. */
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
    /* The answer itself will tell whom the role sees: in read parameters the senior ones will add nothing. */
    const labelled = found?.records.filter(({ label }) => !isReading(route) || label === 'foreign') ?? []
    return labelled.map((foreign) => ({
      foreign: [foreign],
      title: `${field}=${foreign.label}`,
      address: own.address,
      body: put(foreign.value),
      field,
      isFile: found!.isFile,
      nothing: { address: own.address, body: put(nowhere(foreign.value)) },
    }))
  })
  const ownIds = params.flatMap(({ records: { own: id } }) => id ?? [])
  return { ...route, shots: [own, ...rest, ...fields], undescribed: [...undescribed], ownIds }
}

export async function walk(options: AccessTableOptions, routes: readonly ApiRoute[], journal: Journal): Promise<Walk> {
  const { host, people, personal = {}, bodies = {}, skip = {}, buttons = {}, self = [], params = {} } = options
  const named = Object.values(params).flatMap((overrides) => Object.values(overrides).map(recordsOf))
  const records = createRecords(options.records, options.files, options.links, named)
  const roles = Object.keys(people)
  const everyone = Object.values(people).map(({ id }) => id)

  const missing = await journal.missing([...everyone, ...records.ids])
  if (missing.length > 0) {
    throw new Error(
      `not in the database: ${missing.join(', ')} — a refusal of a record that is not there proves nothing`,
    )
  }
  /* Names under which a foreign value can be sent: a column, a record kind and their lists. */
  const columns = await journal.names()
  const kinds = Object.keys(options.records).flatMap((kind) => [kind, `${kind}s`, `${kind}Id`, `${kind}Ids`])
  const lists = columns.filter((name) => name.endsWith('Id')).map((name) => `${name}s`)
  const names = [...new Set([...columns, ...lists, ...kinds, ...FILE_FIELDS])]
  const foreignFields = names.flatMap((name) => {
    const { isFile, records: [foreign] = [] } = records.foreignOf({ path: [name], value: '' }) ?? {}
    return foreign === undefined ? [] : [{ path: [name] as [string], value: foreign.value, isFile }]
  })
  const filters = foreignFields.flatMap(({ path, value, isFile }) => (isFile ? [] : [{ path, value: nowhere(value) }]))
  const sources = Object.entries(personal).flatMap(([field, rule]) =>
    'also' in rule ? Object.entries(rule.also).map(([column, link]) => ({ field, column, link })) : [],
  )
  const planted = await journal.plant(
    Object.keys(personal),
    sources,
    everyone,
    records.marks.map(({ value }) => value),
  )
  const absent = Object.keys(personal).filter((name) => !planted.some(({ field }) => field === name))
  if (absent.length > 0) throw new Error(`personal: no person in the database has ${absent.join(', ')}`)
  /* After the personal marks: a column may be both. */
  const secrets = createSecrets(await journal.secrets(options.secrets ?? []), [...everyone, ...records.ids])
  /* Whoever stands in the table of the signed-in is a person too: `self` puts the caller in their place, and a part's route names one. */
  const persons = new Set<string | undefined>([...everyone, ...(await journal.persons(everyone, records.ids))])
  /* Before the log starts: what the parts seed stays until the end. */
  const parts = await openParts({
    sql: journal.sql,
    routes,
    ids: Object.fromEntries(Object.entries(people).map(([role, { id }]) => [role, id])),
    records: options.records,
    persons,
    ask: (role, address) => call(role, 'GET', { address, body: {} }),
  })
  await journal.keep()

  async function call(role: string, method: string, { address, body }: Target): Promise<Answer> {
    const headers = new Headers({ origin: host, cookie: people[role]?.cookie ?? '' })
    const url = new URL(host + address)
    const init: RequestInit = { method, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) }
    if (method === 'GET') {
      for (const [name, value] of Object.entries(body as Fields)) {
        for (const item of [value].flat()) url.searchParams.append(name, String(item))
      }
    } else if (isRaw(body)) {
      /* A form and a blob name their type themselves. */
      if (body instanceof Uint8Array) headers.set('content-type', 'application/octet-stream')
      init.body = body
    } else {
      headers.set('content-type', 'application/json')
      init.body = JSON.stringify(body)
    }
    try {
      const response = await fetch(url, init)
      const text = await response.text()
      return {
        status: response.status,
        text: `${response.headers.get('location') ?? ''}${text}`,
        json: parsed(text),
        isOpaque: !TEXTUAL.test(response.headers.get('content-type') ?? ''),
        cookies: [headers.get('cookie'), ...response.headers.getSetCookie()].join('; '),
      }
    } catch {
      return { status: 0, text: '', json: undefined }
    }
  }
  /** Sends the request and restores the database. Reads run in parallel, so which of them wrote
   * which row cannot be told. */
  async function send(role: string, route: ApiRoute, { address, body }: Target): Promise<Outcome> {
    const answer = await call(role, route.method, { address: parts.addressFor(role, address), body })
    return { answer, changes: isReading(route) ? [] : await journal.take() }
  }

  /** Did foreign records give a different result than nonexistent ones. Otherwise the endpoint is either
   * closed or has nothing to show. */
  async function isTelling(role: string, endpoint: Endpoint, shot: Shot, outcome: Outcome): Promise<boolean> {
    const ids = shot.foreign.map(({ value }) => value)
    const contentOfNothing = ({ answer }: Outcome): string => contentOf(answer, ids.map(nowhere))
    const nothing = await send(role, endpoint, shot.nothing!)
    if (didOf(outcome) !== didOf(nothing)) return true
    /* An upload link into the record's directory: issued without checking whose it is and whether it exists. */
    if (ids.some((id) => outcome.answer.text.includes(`/${id}/`))) return true
    if (contentOf(outcome.answer, ids) === contentOfNothing(nothing)) return false
    /* A response that is different every time leaves nothing to compare with. */
    return contentOfNothing(await send(role, endpoint, shot.nothing!)) === contentOfNothing(nothing)
  }

  /** Fields the endpoint can do without but knows. */
  async function optionalOf(role: string, route: ApiRoute, { address, body }: Target, answer: Answer): Promise<Places> {
    if (!isFields(body) || Array.isArray(body) || isRaw(body)) return { places: [], unclear: [] }
    const ask = async (candidate: unknown): Promise<Answer> =>
      (await send(role, route, { address, body: candidate })).answer
    const inBody = (leaf: Leaf): Place => ({ ...leaf, body })
    if (isReading(route)) {
      const filtered = (await knownFilters(ask, body, answer, filters)).map(inBody)
      const picked = await selectionOf(ask, body, answer)
      return { places: [...filtered, ...picked.places], unclear: picked.unclear }
    }

    const places: Place[] = []
    const unclear: string[] = []
    const known = await knownFields(ask, body, names)
    for (const name of known) {
      const about = records.foreignOf({ path: [name], value: '' })
      if (about?.records.length === 0) continue
      /* First an own value the schema accepts: else its rejection of the value's type would pass for a refusal of a foreign one. */
      const found = await findBody(ask, records.ownOf, [], { ...body, [name]: {} })
      const leaves = leavesOf(Reflect.get(found.body as Fields, name), [name])
      if (isWellFormed(found.answer)) places.push(...leaves.map((leaf) => ({ ...leaf, body: found.body })))
      else unclear.push(name)
    }

    const silent = foreignFields.filter(({ path: [name], value }) => !known.includes(name) && isDistinct(value))
    const written = await writtenFields(
      async (candidate) => {
        const outcome = await send(role, route, { address, body: candidate })
        /* Only what the request set: a value that stood in the row before says nothing about the field. */
        const set = outcome.changes.map(({ before, after }) =>
          before === null || after === null
            ? after
            : Object.fromEntries(
                Object.entries(after).filter(([column, value]) => !Bun.deepEquals(before[column], value)),
              ),
        )
        return { answer: outcome.answer, written: JSON.stringify(set) }
      },
      body,
      silent,
    )
    return { places: [...places, ...written.map(inBody)], unclear }
  }

  /** The library's select answers `?selectedIds=` with what it is asked for. No column bears the name, so the kind is found by asking. */
  async function selectionOf(ask: (query: unknown) => Promise<Answer>, query: Fields, answer: Answer): Promise<Places> {
    const [first] = optionsOf(answer.json)
    const none = { places: [], unclear: [] }
    if (first === undefined) return none
    /* Asked for a record that is not there, the select lists nothing; a list that ignores the parameter stays. */
    if (optionsOf((await ask({ ...query, selectedIds: nowhere(first) })).json).length > 0) return none
    for (const own of records.owns) {
      const picked = { ...query, selectedIds: own }
      if (optionsOf((await ask(picked)).json).includes(own)) {
        return { places: [{ path: ['selectedIds'], value: own, body: picked }], unclear: [] }
      }
    }
    return { places: [], unclear: ['selectedIds'] }
  }

  /** A button that stands for fields of its route: the same requests about records once more, with them. */
  function probesOf(route: ApiRoute, shots: readonly Shot[]): Shot[] {
    return Object.entries(buttons).flatMap(([name, button]) => {
      if (typeof button === 'string' || button.route !== keyOf(route)) return []
      const merged = (body: unknown): unknown => ({ ...(body as Fields), ...button.body })
      return shots
        .filter(({ field }) => field === undefined)
        .map((shot) => ({
          ...shot,
          title: [shot.title, name].filter(Boolean).join(' + '),
          button: name,
          body: merged(shot.body),
          ...(shot.nothing && { nothing: { address: shot.nothing.address, body: merged(shot.nothing.body) } }),
        }))
    })
  }

  /** The request about a record of one's own, with the caller where a person stands. */
  function selfShot(route: ApiRoute, parameters: readonly Parameter[], places: readonly Place[], own: Shot): Shot {
    let at = 0
    const address = route.route.replaceAll(PATH_PARAMETER, () => {
      const kind = parameters[at++]!.records
      return Object.values(kind).some((id) => persons.has(id)) ? SELF : encodeURIComponent(kind.own!)
    })
    const body = places.reduce(
      (sent, place) =>
        records.foreignOf(place)?.records.some(({ value }) => persons.has(value))
          ? withValue(sent, place.path, SELF)
          : sent,
      own.body,
    )
    if (address === own.address && body === own.body) {
      throw new Error(`self: "${keyOf(route)}" — no person in the request`)
    }
    return { foreign: [], title: 'self', address, body, isSelf: true }
  }

  const selves = routeEntries('self', self, routes)
  /** Prepares requests to the route: looks for a body that lets at least someone into their own record.
   * A string is why there is no point calling it at all. */
  async function prepare(route: ApiRoute): Promise<Endpoint | string> {
    const overrides = params[keyOf(route)] ?? {}
    const part = parts.of(route)
    const parameters = [...route.route.matchAll(PATH_PARAMETER)].map(({ index, groups }) => {
      const [path, name] = [route.route.slice(0, index), groups?.name ?? '']
      /* What is named for this endpoint replaces the records of the kind label by label. */
      const override = overrides[name]
      const kind = part?.records?.[name] ?? records.ofParameter(path, name)
      return { path, name, records: { ...kind, ...(override === undefined ? {} : recordsOf(override)) } }
    })
    const unknown = parameters.find((param) => param.records.own === undefined)
    if (unknown) return `record not described: ${unknown.path}:${unknown.name}`

    const { address } = addressShots(route, parameters, undefined).own
    let body: unknown = bodies[keyOf(route)] ?? part?.body ?? {}
    let refusal: Answer | undefined
    for (const role of roles) {
      const ask = async (candidate: unknown): Promise<Answer> =>
        (await send(role, route, { address, body: candidate })).answer
      const found = isRaw(body) ? { body, answer: await ask(body) } : await findBody(ask, records.ownOf, names, body)
      ;({ body } = found)
      const { status } = found.answer
      if (status === 0) return `no answer within ${TIMEOUT_MS / 1000} s`
      if (status < 400) {
        /* A part's body holds no record of the project, and a raw one has no fields: nothing to swap or to probe. */
        const holdsNoRecords = part !== undefined || isRaw(body)
        const { places, unclear } = holdsNoRecords
          ? { places: [], unclear: [] }
          : await optionalOf(role, route, { address, body }, found.answer)
        const own = holdsNoRecords ? [] : leavesOf(body).map((leaf) => ({ ...leaf, body }))
        const all = [...own, ...places]
        const endpoint = endpointOf(route, parameters, body, { places: all, unclear }, records)
        const more = probesOf(route, endpoint.shots)
        if (closest(selves, route)) more.push(selfShot(route, parameters, all, endpoint.shots[0]))
        return { ...endpoint, shots: [...endpoint.shots, ...more] }
      }
      if (refusal === undefined || !REFUSED.has(status)) refusal = found.answer
    }
    /* The refusal is the same for own and foreign values, so it will tell nothing about the fields. */
    const endpoint = endpointOf(route, parameters, body, { places: [], unclear: [] }, records)
    return { ...endpoint, refusal: refusalOf(refusal!, secrets.hide) }
  }

  const flags: Flag[] = []

  async function fire(endpoint: Endpoint, shot: Shot, role: string): Promise<Result> {
    const me = people[role]
    const sent = shot.isSelf
      ? {
          address: shot.address.replaceAll(SELF, encodeURIComponent(me!.id)),
          body: isRaw(shot.body)
            ? shot.body
            : (JSON.parse(JSON.stringify(shot.body).replaceAll(SELF, me!.id)) as unknown),
        }
      : shot
    const outcome = await send(role, endpoint, sent)
    const { status, text, json, cookies = '' } = outcome.answer
    const isAnswered = status > 0 && status < 400
    const writes = new Set(me?.writes)
    const part = parts.of(endpoint)
    const visible = new Set([...(me?.reads ?? []), ...writes, ...(part?.readers?.has(role) ? ['foreign'] : [])])
    /* A person is not foreign to themselves, even if their record has a label; neither is what the endpoint takes for its own record. */
    const marks = records.marks.filter(({ value }) => value !== me?.id && !endpoint.ownIds.includes(value))
    const foreign = shot.foreign.filter(({ value }) => value !== me?.id)
    const isForeign = (label: string): boolean => foreign.some((record) => record.label === label)
    /* Handing your own to a senior is not changing the senior: naming them in the body is allowed. A foreign one can't even be named. */
    const isReference = shot.field !== undefined && !shot.isFile && !isForeign('foreign')

    /* The previous row shows whose row it is. A new row about someone the request did not name
       is a notification to them, not an edit of their record. */
    const touched = outcome.changes.flatMap((change) => {
      const [before, after] = [JSON.stringify(change.before), JSON.stringify(change.after)]
      return marks
        .filter(({ token, label }) => token.test(before) || (isForeign(label) && !isReference && token.test(after)))
        .map(({ label }) => ({ label, what: describeChange(change) }))
    })
    const trace = touched.find(({ label }) => isForeign(label))

    /* Nobody has got in here, so a 404 may as well be about a file the stand does not have. */
    const isVague = status === 404 && endpoint.refusal !== undefined
    /* With its own value in that field the body went through, so the foreign one was refused. The same goes for oneself. */
    const isSwapped = shot.field !== undefined || shot.isSelf === true
    const isRefused = REFUSED.has(status) || (isSwapped && status >= 400 && status < 500)
    let isOpen: boolean | undefined = isRefused && !isVague ? false : undefined
    if (trace) isOpen = true
    else if (isAnswered) {
      const isCertain = foreign.length === 0 || shot.isFile
      if (isCertain || (await isTelling(role, endpoint, shot, outcome))) isOpen = true
    }

    const problems = new Map<string, Problem>()
    const report = (what: string, labels: readonly string[], field = shot.field): void => {
      problems.set(what, { text: what, field, labels })
    }
    /* A stranger that a finding of this request names already is not told about twice. */
    const isNamed = (label: string): boolean => [...problems.values()].some(({ labels }) => labels.includes(label))
    const strangers = foreign.map(({ label }) => label)
    const late = isAnswered ? '' : `answered ${status} but `
    if (shot.isSelf && isAnswered) report(`let act on oneself: ${status}`, ['self'])
    if (shot.isFile) {
      if (trace) report(`${late}stored the address of a foreign file: ${trace.what}`, [trace.label])
      else if (isAnswered)
        report(`accepted the address of a foreign file (${status}), the database has no trace`, strangers)
    } else {
      for (const { label, what } of touched) {
        if (!writes.has(label)) report(`${late}${what}${isForeign(label) ? '' : `: ${label}`}`, [label])
      }
      const permitted = isReading(endpoint) ? visible : writes
      const opened = strangers.filter((label) => !permitted.has(label) && !isNamed(label))
      if (isOpen && !isReference && opened.length > 0) report(`let in: ${status}`, opened)
    }

    const seen = new Set<string>()
    if (isAnswered) {
      const request = namedIn(sent.address, sent.body)
      for (const { token, label, value } of marks) {
        if (!token.test(text) || token.test(request) || part?.authors?.has(value)) continue
        if (foreign.length === 0) seen.add(label)
        if (!visible.has(label) && !isNamed(label)) report(`shows ${label}`, [label])
      }
      for (const { field, person, value } of planted) {
        if (person === me?.id || !text.includes(value)) continue
        seen.add(field)
        const rule = personal[field]!
        if (!('roles' in rule ? rule.roles : rule).includes(role)) report(`shows another person's ${field}`, [], field)
      }
      if (isReading(endpoint)) flags.push(...flagsOf(role, json))
    }
    secrets.see(status, text, cookies)
    /* A secret counts in any answer, a refusal too. */
    for (const name of secrets.find(text, outcome.changes, isRaw(sent.body) ? undefined : sent.body, cookies)) {
      seen.add(name)
      problems.set(name, { text: `shows ${name}`, field: name, labels: [], isSecret: true })
    }
    return { endpoint, shot, role, status, isOpen, seen: [...seen], problems: [...problems.values()] }
  }

  const results: Result[] = []
  /** One role on one endpoint: sending foreign values in fields makes sense only if it was let into its own record. */
  async function visit(endpoint: Endpoint, role: string): Promise<void> {
    let isLetIn: boolean | undefined
    for (const shot of endpoint.shots) {
      if ((shot.field !== undefined && !isLetIn) || (shot.isSelf && role === GUEST)) continue
      let result = await fire(endpoint, shot, role)
      /* A finding must reproduce: a late write from a previous request won't arrive a second time. */
      if (result.problems.length > 0) result = await fire(endpoint, shot, role)
      results.push(result)
      if (shot.foreign.length === 0) isLetIn = result.isOpen
    }
  }

  const missed = new Map<string, string>()
  const skipped = routeEntries('skip', Object.keys(skip), routes)
  async function visitAll(route: ApiRoute): Promise<void> {
    /* A part's reason not to call stands until the project gives a body of its own. */
    const reason =
      skip[closest(skipped, route)?.key ?? ''] ??
      (bodies[keyOf(route)] === undefined ? parts.of(route)?.skip : undefined)
    const isVague = route.method === '*' || CATCH_ALL.test(route.route)
    const endpoint =
      reason ?? (isVague ? 'answers for many routes: name in bodies the ones to check' : await prepare(route))
    if (typeof endpoint === 'string') missed.set(keyOf(route), endpoint)
    else for (const role of [GUEST, ...roles]) await visit(endpoint, role)
  }

  await inParallel(routes.filter(isReading), visitAll)
  await journal.take()
  /* One at a time: everything that appeared in the log was written by this request. */
  for (const route of routes.filter((candidate) => !isReading(candidate))) await visitAll(route)

  /* If a role is answered like a guest, it did not sign in, and the table would prove nothing about it. */
  const statusesOf = (role: string): string =>
    results
      .filter((result) => result.role === role && result.shot.foreign.length === 0 && !result.shot.isSelf)
      .map(({ endpoint, status }) => `${keyOf(endpoint)} ${status}`)
      .toSorted()
      .join()
  const stranger = roles.find((role) => statusesOf(role) === statusesOf(GUEST))
  if (stranger !== undefined)
    throw new Error(`people: the server takes "${stranger}" for a guest — the cookie did not work`)
  /* Every write is undone by now. Setting what a record already holds is no change, and a route lets that in to whoever may not change it. */
  const settled = new Set<string>()
  for (const [name, button] of Object.entries(buttons)) {
    if (typeof button === 'string') continue
    for (const id of await journal.holding(records.ids, button.body)) settled.add(`${name} ${id}`)
  }
  return { results, missed, flags, settled, unseen: secrets.unseen() }
}
