import type { Checkout } from './checkout.ts'
import { definePlacesGuard } from './guard.ts'
import { closing, findCalls, lineOf, readSource, type Source } from './source.ts'
import { tagsOf } from './template.ts'

interface Route {
  segments: readonly string[]
  /** Нет метода в имени файла — отвечает на любой. */
  method: string | undefined
}

const ROUTE_FILE =
  /(?:^|\/)server\/(?:routes\/)?(?<path>.+?)(?:\/index)?(?:\.(?<method>get|head|patch|post|put|delete|options))?\.ts$/u

function routesOf(project: Checkout): Route[] {
  return (
    project
      .files('{server,layers/*/server}/{api,routes}/**/*.ts')
      .map((file) => ROUTE_FILE.exec(file)?.groups ?? {})
      .map(({ path = '', method }) => ({ segments: path.split('/'), method: method?.toUpperCase() }))
      /* Ловушка всего `/api/**` отвечает только «такой ручки нет». */
      .filter(({ segments: [root, next = ''] }) => root === 'api' && !next.startsWith('[...'))
  )
}

interface Address {
  offset: number
  /** На месте `${…}` и приписанного через `+` — звёздочка. */
  path: string
  /** Первый аргумент `$fetch`: адрес записан целиком. В переменной или обёртке он бывает и началом. */
  isWhole: boolean
  method: string | undefined
}

function addressesIn(source: Source): Address[] {
  const { code, bare } = source
  if (!code.includes('/api/')) return []
  const calls = findCalls(source, /(?<![\w$.])\$fetch(?:<[^()]*>)?\(/gu)
  return Array.from(code.matchAll(/["'`]\/api\//gu), ({ index }) => {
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
    const method = /\bmethod\s*:\s*["'](?<name>\w+)["']/u.exec(options)?.groups?.name
    /* Настройки из переменной или с `...` могут нести свой метод. */
    const isGet = call !== undefined && options.startsWith('{') && !/\.\.\.|\bmethod\b/u.test(options)
    return {
      offset: index,
      path,
      isWhole: call !== undefined,
      method: method?.toUpperCase() ?? (isGet ? 'GET' : undefined),
    }
  })
}

function isServed({ path, isWhole, method }: Address, routes: readonly Route[]): boolean {
  const address = path.split('/').filter(Boolean)
  /* `/api/orders${query}`: в приписанном бывает и продолжение адреса. */
  const isOpen = !isWhole || /[^/]\*$/u.test(path)
  return routes.some((route) => {
    if (method !== undefined && route.method !== undefined && route.method !== method) return false
    const catchAll = route.segments.findIndex((segment) => segment.startsWith('[...'))
    if (catchAll === -1 && !isOpen && route.segments.length !== address.length) return false
    return address.slice(0, catchAll === -1 ? undefined : catchAll).every((segment, index) => {
      const own = route.segments[index]
      if (own === undefined || own.includes('[')) return own !== undefined
      return segment.includes('*') ? own.startsWith(segment.slice(0, segment.indexOf('*'))) : own === segment
    })
  })
}

/**
 * Адрес `/api/…` в коде браузера ведёт на ручку, с тем же методом. Типы этого не держат: у `$fetch<Тип>(…)`, у адреса в переменной и у `src` в
 * разметке Nuxt адрес не сверяет, и вызов удалённой ручки живёт до первого щелчка. Ручек, заведённых модулем или в `nuxt.config.ts`, гард не
 * видит.
 */
export const apiRoutesGuard = definePlacesGuard('Адреса API', 'у каждого адреса есть ручка', (project) => {
  const routes = routesOf(project)
  if (routes.length === 0) return []
  const missing = (source: Source): Address[] => addressesIn(source).filter((address) => !isServed(address, routes))
  const report = (file: string, line: number, { path, method }: Address): string =>
    `${file}:${line}: ${method === undefined ? '' : `${method} `}${path} — такой ручки нет`

  return project.files('{app,shared,layers}/**/*.{ts,vue}').flatMap((file) => {
    const source = project.source(file)
    const inScript = missing(source).map((address) => report(file, lineOf(source.code, address.offset), address))
    const inTemplate = (file.endsWith('.vue') ? tagsOf(project, file) : []).flatMap((tag) =>
      [...tag.props.values(), ...tag.events.values().map(({ code }) => code)]
        .filter((value) => value.includes('/api/'))
        /* Значение без кавычек — обычный атрибут: `src="/api/avatar"`. */
        .flatMap((value) => missing(readSource(value.startsWith('/api/') ? `'${value}'` : value)))
        .map((address) => report(file, tag.line, address)),
    )
    return [...inScript, ...inTemplate]
  })
})
