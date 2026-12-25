import type { Checkout } from './checkout.ts'
import { DEV_ROUTE } from './dev-sign-in.ts'
import { definePlacesGuard } from './guard.ts'
import { closing, findCalls, lineOf, readSource, type Source, topLevel } from './source.ts'
import { tagsOf } from './template.ts'

interface Route {
  file: string
  segments: readonly string[]
  /** No method in the file name means it answers any method. */
  method: string | undefined
}

const ROUTE_FILE =
  /(?:^|\/)server\/(?:routes\/)?(?<path>.+?)(?:\/index)?(?:\.(?<method>get|head|patch|post|put|delete|options))?\.ts$/u

function routesOf(project: Checkout): Route[] {
  return (
    project
      .files('{server,layers/*/server}/{api,routes}/**/*.ts')
      .map((file) => ({ file, ...ROUTE_FILE.exec(file)?.groups }))
      .map(({ file, path = '', method }: { file: string; path?: string; method?: string }) => ({
        file,
        segments: path.split('/'),
        method: method?.toUpperCase(),
      }))
      /* A catch-all for the whole of `/api/**` only answers "no such endpoint". */
      .filter(({ segments: [root, next = ''] }) => root === 'api' && !next.startsWith('[...'))
  )
}

interface Address {
  offset: number
  /** An asterisk stands in place of `${…}` and of anything appended with `+`. */
  path: string
  /** The first argument of `$fetch`: the address is written in full. In a variable or a wrapper it may also be just the beginning. */
  isWhole: boolean
  method: string | undefined
}

const OWN_ADDRESS = /["'`]\/api\//gu
/* `${host}/api/…` as well: in the tab that is somebody else's service, in our own services it is this project. */
const ANY_ADDRESS = /["'`}]\/api\//gu

function addressesIn(source: Source, start: RegExp): Address[] {
  const { code, bare } = source
  if (!code.includes('/api/')) return []
  const calls = findCalls(source, /(?<![\w$.])\$fetch(?:<[^()]*>)?\(/gu)
  /* `detailQueryOptions('Order', (id) => `/api/orders/${id}`)`: a query reads, whatever wrapper sends it. */
  const queries = findCalls(source, /(?<![\w$.])\w*[qQ]uer(?:y|ies)\w*(?:<[^()]*>)?\(/gu)
  return Array.from(code.matchAll(start), ({ index }) => {
    let path = ''
    let end = index + 1
    for (; end < code.length && !/["'`\s?#]/u.test(code[end] ?? ''); end += 1) {
      const isHole = code.startsWith('${', end)
      path += isHole ? '*' : code[end]
      if (isHole) end = closing(bare, end + 1)
    }
    if (/^["'`]\s*\+/u.test(bare.slice(end, end + 80))) path += '*'

    const call = calls.find(({ open }) => open < index && code.slice(open + 1, index).trim() === '')
    const options = call?.args[1] ?? '{}'
    const own = topLevel(options)
    const method = /\bmethod\s*:\s*["'](?<name>\w+)["']/u.exec(own)?.groups?.name
    /* Options from a variable or with `...` may carry their own method. */
    const isGet = call !== undefined && options.startsWith('{') && !/\.\.\.|\bmethod\b/u.test(own)
    const isRead =
      code.slice(0, index).trimEnd().endsWith('=>') && queries.some(({ open, close }) => open < index && index < close)
    return {
      offset: index,
      path,
      isWhole: call !== undefined,
      method: method?.toUpperCase() ?? (isGet || isRead ? 'GET' : undefined),
    }
  })
}

function leadsTo({ path, isWhole, method }: Address, route: Route): boolean {
  const address = path.split('/').filter(Boolean)
  if (method !== undefined && route.method !== undefined && route.method !== method) return false
  const catchAll = route.segments.findIndex((segment) => segment.startsWith('[...'))
  if (catchAll === -1 && isWhole && route.segments.length !== address.length) return false
  return address.slice(0, catchAll === -1 ? undefined : catchAll).every((segment, index) => {
    const own = route.segments[index]
    if (own === undefined || own.includes('[')) return own !== undefined
    return segment.includes('*') ? own.startsWith(segment.slice(0, segment.indexOf('*'))) : own === segment
  })
}

/** Every `/api/…` a source names, in its script and in its template. */
function placesIn(project: Checkout, file: string, start: RegExp): { line: number; address: Address }[] {
  const source = project.source(file)
  const inScript = addressesIn(source, start).map((address) => ({ line: lineOf(source.code, address.offset), address }))
  const inTemplate = (file.endsWith('.vue') ? tagsOf(project, file) : []).flatMap((tag) =>
    [...tag.props.values(), ...tag.events.values().map(({ code }) => code)]
      .filter((value) => value.includes('/api/'))
      /* A value without quotes is a plain attribute: `src="/api/avatar"`. */
      .flatMap((value) => addressesIn(readSource(value.startsWith('/api/') ? `'${value}'` : value), start))
      .map((address) => ({ line: tag.line, address })),
  )
  return [...inScript, ...inTemplate]
}

/**
 * An `/api/…` address in browser code leads to an endpoint, with the same method. Types do not enforce this:
 * Nuxt does not check the address in `$fetch<Type>(…)`, in an address held in a variable or in `src` in markup,
 * and a call to a deleted endpoint survives until the first click. The guard does not see endpoints
 * registered by a module or in `nuxt.config.ts`.
 */
export const apiRoutesGuard = definePlacesGuard('Адреса API', 'у каждого адреса есть ручка', (project) => {
  const routes = routesOf(project)
  return project.files('{app,shared,layers}/**/*.{ts,vue}').flatMap((file) =>
    placesIn(project, file, OWN_ADDRESS)
      .filter(({ address }) => !routes.some((route) => leadsTo(address, route)))
      .map(
        ({ line, address: { path, method } }) =>
          `${file}:${line}: ${method === undefined ? '' : `${method} `}${path} — такой ручки нет`,
      ),
  )
})

const CODE = '{app,shared,layers,server,services,packages,scripts}/**/*.{ts,vue}'
/* Probes, webhooks and rollout checks are named here. */
const SETTINGS = '{nuxt.config.ts,package.json,deploy/**/*.{yaml,yml},lanes/**/*,.github/**/*.yml}'

/**
 * A route that nobody calls: neither the tab, nor the server, nor a script or a setting names its address. The page that called it is gone, and the route is
 * still open to everyone who is signed in, with the rules of the day it was written. Tests do not count: they outlive the page too, and only `/api/test/…` is
 * there for them. A catch-all is skipped, its callers are libraries.
 */
export const idleRoutesGuard = definePlacesGuard('Idle routes', 'every route has a caller', (project) => {
  /* `const FILES = '/api/files'`, and `${FILES}/${id}/download` in this file or in another one. */
  const constants = new Map<string, { file: string; address: Address }[]>()
  const called = [
    ...project.files(CODE).flatMap((file) => {
      const { code } = project.source(file)
      return placesIn(project, file, ANY_ADDRESS).map(({ address }) => {
        /* `const BASE = isMine ? '/api/a' : '/api/b'` too: each is known under the name. */
        const name = /.*\b(?:const|let)\s+(?<name>\w+)(?::[^=]+)?\s*=(?!>)[^;]*$/su.exec(
          code.slice(Math.max(0, address.offset - 160), address.offset),
        )?.groups?.name
        if (name !== undefined) constants.set(name, [...(constants.get(name) ?? []), { file, address }])
        return address
      })
    }),
    ...project
      .files('test/**/*.ts')
      .flatMap((file) => placesIn(project, file, ANY_ADDRESS))
      .flatMap(({ address }) => (address.path.startsWith('/api/test/') ? [address] : [])),
    ...project
      .files(SETTINGS)
      .flatMap((file) => project.text(file).match(/\/api\/[\w./-]*/gu) ?? [])
      .map((path): Address => ({ offset: 0, path, isWhole: true, method: undefined })),
  ]
  /* `${endpoint}/export`, where the address came as an argument: which one, the code does not say. */
  const tails = new Set<string>()
  for (const file of project.files(CODE)) {
    const { code } = project.source(file)
    for (const { groups } of code.matchAll(/`\$\{(?<name>\w+)(?:\.value)?\}(?<tail>\/[^`\s?#]+)/gu)) {
      const known = constants.get(groups?.name ?? '') ?? []
      /* Two files may give one name to different addresses. */
      const own = known.filter((constant) => constant.file === file)
      const tail = (groups?.tail ?? '').replaceAll(/\$\{[^}]*\}/gu, '*')
      if (known.length === 0) tails.add(tail.slice(1))
      called.push(...(own.length > 0 ? own : known).map(({ address }) => ({ ...address, path: address.path + tail })))
    }
  }
  return routesOf(project)
    .filter(({ file, segments }) => !DEV_ROUTE.test(file) && !segments.some((segment) => segment.startsWith('[...')))
    .filter(
      (route) =>
        !called.some((address) => {
          /* `base + '/' + id`: one part may be added to an address kept in a variable, a parameter or a word that the code adds somewhere. */
          const [added, ...rest] = route.segments.slice(address.path.split('/').filter(Boolean).length)
          return (
            leadsTo(address, route) &&
            rest.length === 0 &&
            (added === undefined || added.startsWith('[') || tails.has(added))
          )
        }),
    )
    .map(
      ({ file, segments, method = 'any method' }) =>
        `${file}:1: ${method} /${segments.join('/')} — nobody here calls it: delete it, or name in \`except\` who calls it. The gateway log does not show callers inside the cluster`,
    )
})
