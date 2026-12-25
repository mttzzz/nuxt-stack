/* РАЗБОР ИСХОДНИКА ДЛЯ ГАРДОВ. Искать по тексту как есть нельзя: пример в комментарии и слово в строке дали бы ложные находки, а скобка в
   строке сбила бы счёт. Длина и переводы строк сохраняются, поэтому смещения и номера строк те же, что в файле. */

export interface Source {
  /** Комментарии погашены пробелами. */
  code: string
  /** Погашено и содержимое строк, шаблонов и регулярок: скобки, запятые и слова здесь — только настоящий код. */
  bare: string
}

/* Без флага `u`: символ из двух кодовых единиц обязан дать два пробела, иначе съедут смещения. */
const blank = (text: string): string => text.replaceAll(/[^\n]/g, ' ')

/* После чего `/` начинает регулярку, а не деление. */
const REGEX_BEFORE =
  /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|else|do|await|yield))$/u
const TAIL_LENGTH = 12

/* Конец строки в кавычках. Незакрытая кончается на переводе строки: апостроф в тексте не съедает весь остаток файла. */
function quotedEnd(text: string, start: number): number {
  const quote = text[start]
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') index += 1
    else if (char === quote) return index + 1
    else if (char === '\n') return index
  }
  return text.length
}

/* Конец регулярки или `undefined`, если до перевода строки она не закрылась — значит, это было деление. */
function regexEnd(text: string, start: number): number | undefined {
  let inClass = false
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\n') return undefined
    if (char === '\\') index += 1
    else if (char === '[') inClass = true
    else if (char === ']') inClass = false
    else if (char === '/' && !inClass) return index + 1
  }
  return undefined
}

/* Конец неизменной части шаблона: до закрывающего апострофа или до `${`. */
function templateChunkEnd(text: string, start: number): number {
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') index += 1
    else if (char === '`' || (char === '$' && text[index + 1] === '{')) return index
  }
  return text.length
}

export function readSource(text: string): Source {
  const code: string[] = []
  const bare: string[] = []
  const interesting = /["'`/{}]/gu
  /* Открытые `${…}`: сколько фигурных скобок открыто внутри каждой. */
  const holes: number[] = []
  let position = 0
  let tail = ''

  const keep = (end: number): void => {
    const part = text.slice(position, end)
    code.push(part)
    bare.push(part)
    tail = (tail + part).trimEnd().slice(-TAIL_LENGTH)
    position = end
  }
  const erase = (end: number): void => {
    const part = blank(text.slice(position, end))
    code.push(part)
    bare.push(part)
    position = end
  }
  const hide = (end: number): void => {
    const part = text.slice(position, end)
    code.push(part)
    bare.push(blank(part))
    position = end
  }
  const template = (): void => {
    hide(templateChunkEnd(text, position))
    if (text[position] === '$') {
      holes.push(0)
      keep(position + 2)
    } else {
      keep(position + 1)
    }
  }

  while (position < text.length) {
    interesting.lastIndex = position
    const next = interesting.exec(text)
    keep(next?.index ?? text.length)
    const char = text[position]
    const hole = holes.at(-1)

    if (char === '"' || char === "'") {
      const end = quotedEnd(text, position)
      keep(position + 1)
      if (text[end - 1] === char) {
        hide(end - 1)
        keep(end)
      } else {
        hide(end)
      }
    } else if (char === '`') {
      keep(position + 1)
      template()
    } else if (char === '/' && text[position + 1] === '/') {
      const end = text.indexOf('\n', position)
      erase(end === -1 ? text.length : end)
    } else if (char === '/' && text[position + 1] === '*') {
      const end = text.indexOf('*/', position + 2)
      erase(end === -1 ? text.length : end + 2)
    } else if (char === '/') {
      const end = REGEX_BEFORE.test(tail) ? regexEnd(text, position) : undefined
      keep(position + 1)
      if (end !== undefined) {
        hide(end - 1)
        keep(end)
      }
    } else if (char === '}' && hole === 0) {
      holes.pop()
      keep(position + 1)
      template()
    } else if (char !== undefined) {
      if (hole !== undefined) holes[holes.length - 1] = hole + (char === '{' ? 1 : -1)
      keep(position + 1)
    }
  }
  return { code: code.join(''), bare: bare.join('') }
}

/* Атрибут берётся вместе с кавычками: в `generic="T extends Row<any>"` скобка `>` тег не закрывает. */
const SCRIPT = /(?<tag><script\b(?:"[^"]*"|'[^']*'|[^'">])*>)(?<body>[\s\S]*?)<\/script>/gu

/** В `.vue` кодом считаются только блоки `<script>`: в шаблоне кавычки и `//` значат другое. */
export function readVueSource(text: string): Source {
  let code = ''
  let bare = ''
  let position = 0
  for (const { index, groups: { tag = '', body = '' } = {} } of text.matchAll(SCRIPT)) {
    const start = index + tag.length
    const script = readSource(body)
    const markup = blank(text.slice(position, start))
    code += markup + script.code
    bare += markup + script.bare
    position = start + body.length
  }
  const rest = blank(text.slice(position))
  return { code: code + rest, bare: bare + rest }
}

export function lineOf(text: string, offset: number): number {
  let line = 1
  for (let index = text.indexOf('\n'); index !== -1 && index < offset; index = text.indexOf('\n', index + 1)) line += 1
  return line
}

/** Индекс скобки, парной открывающей в `open`. */
export function closing(bare: string, open: number): number {
  let depth = 0
  for (let index = open; index < bare.length; index += 1) {
    const char = bare[index]
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return bare.length
}

/** Границы значения, начавшегося в `start`: до запятой или скобки уровнем выше. */
export function valueEnd(bare: string, start: number): number {
  for (let index = start; index < bare.length; index += 1) {
    const char = bare[index]
    if (char === ',' || char === ')' || char === ']' || char === '}') return index
    if (char === '(' || char === '[' || char === '{') index = closing(bare, index)
  }
  return bare.length
}

export interface Call {
  line: number
  start: number
  /** Смещения `(` и парной `)`. */
  open: number
  close: number
  args: string[]
}

/** Вызовы, найденные выражением, которое кончается открывающей скобкой: `/\bgetRouterParam\(/gu`. */
export function findCalls({ code, bare }: Source, pattern: RegExp): Call[] {
  return [...bare.matchAll(pattern)].map((match) => {
    const open = match.index + match[0].length - 1
    const close = closing(bare, open)
    const args: string[] = []
    for (let start = open + 1; start < close; start = valueEnd(bare, start) + 1) {
      const arg = code.slice(start, valueEnd(bare, start)).trim()
      if (arg !== '') args.push(arg)
    }
    return { line: lineOf(code, match.index), start: match.index, open, close, args }
  })
}

/** Текст объекта без вложенного: `...headers` и `method` в теле — не настройки самого запроса. */
export function topLevel(object: string): string {
  let text = object.slice(1, -1)
  for (let before = ''; before !== text;) {
    before = text
    text = text.replaceAll(/\{[^{}]*\}|\([^()]*\)|\[[^[\]]*\]/gu, '')
  }
  return text
}

/* Строка-спецификатор после `from`, `import`, `import(`, `require(` и `mock.module(`. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bmock\.module\s*\(\s*)(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Спецификаторы всех импортов исходника, включая типовые и моки: через границы модулей чаще всего ходят именно типы. */
export function specifiersOf({ code }: Source): string[] {
  return [...code.matchAll(SPECIFIER)].map((match) => match.groups?.specifier ?? '')
}

export interface ImportStatement {
  specifier: string
  typeOnly: boolean
  /** Имена в фигурных скобках, как они называются в модуле. */
  names: string[]
}

const STATEMENT =
  /\bimport\s+(?<type>type\s+)?(?<clause>[^"';]*?)\s*from\s*(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Статические импорты `import … from '…'` с именами. */
export function importsOf({ code }: Source): ImportStatement[] {
  return [...code.matchAll(STATEMENT)].map(({ groups }) => {
    const list = /\{(?<names>[^}]*)\}/u.exec(groups?.clause ?? '')?.groups?.names ?? ''
    const names = list.split(',').map((name) => name.trim())
    return {
      specifier: groups?.specifier ?? '',
      typeOnly:
        groups?.type !== undefined || (list !== '' && names.every((name) => name === '' || name.startsWith('type '))),
      names: names.map((name) => name.replace(/^type\s+/u, '').split(/\s+as\s+/u)[0] ?? '').filter(Boolean),
    }
  })
}
