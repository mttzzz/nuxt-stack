/* SOURCE PARSING FOR THE GUARDS. Searching the raw text is not an option: an example in a comment and a word
   in a string would give false findings, and a bracket in a string would throw off the count. Length and
   line breaks are preserved, so offsets and line numbers match the file. */

export interface Source {
  /** Comments are blanked out with spaces. */
  code: string
  /** The contents of strings, templates and regexes are blanked too: brackets, commas and words here are real code only. */
  bare: string
}

/* No `u` flag: a character made of two code units must yield two spaces, otherwise offsets shift. */
const blank = (text: string): string => text.replaceAll(/[^\n]/g, ' ')

/* What a `/` must follow to start a regex rather than a division. */
const REGEX_BEFORE =
  /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|else|do|await|yield))$/u
const TAIL_LENGTH = 12

/* End of a quoted string. An unclosed one ends at the line break: an apostrophe in text does not eat the rest of the file. */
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

/* End of a regex, or `undefined` if it did not close before the line break, which means it was a division. */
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

/* End of the constant part of a template: up to the closing backtick or up to `${`. */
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
  /* Open `${…}`: how many curly braces are open inside each. */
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

/* An attribute is matched together with its quotes: in `generic="T extends Row<any>"` the `>` does not close the tag. */
const SCRIPT = /(?<tag><script\b(?:"[^"]*"|'[^']*'|[^'">])*>)(?<body>[\s\S]*?)<\/script>/gu

/** In `.vue` only `<script>` blocks count as code: in the template, quotes and `//` mean something else. */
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

/** Index of the bracket that matches the opening one at `open`. */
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

/** Bounds of a value that starts at `start`: up to a comma or a bracket one level up. */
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
  /** Offsets of `(` and of the matching `)`. */
  open: number
  close: number
  args: string[]
}

/** Calls found by an expression that ends with the opening parenthesis: `/\bgetRouterParam\(/gu`. */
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

/** Object text without nested content: `...headers` and `method` in the body are not settings of the request itself. */
export function topLevel(object: string): string {
  let text = object.slice(1, -1)
  for (let before = ''; before !== text;) {
    before = text
    text = text.replaceAll(/\{[^{}]*\}|\([^()]*\)|\[[^[\]]*\]/gu, '')
  }
  return text
}

/* The specifier string after `from`, `import`, `import(`, `require(` and `mock.module(`. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bmock\.module\s*\(\s*)(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Specifiers of all imports in the source, including type imports and mocks: types are what most often crosses module boundaries. */
export function specifiersOf({ code }: Source): string[] {
  return [...code.matchAll(SPECIFIER)].map((match) => match.groups?.specifier ?? '')
}

export interface ImportStatement {
  specifier: string
  typeOnly: boolean
  /** Names in the curly braces, as they are called in the module. */
  names: string[]
}

const STATEMENT =
  /\bimport\s+(?<type>type\s+)?(?<clause>[^"';]*?)\s*from\s*(?<quote>["'])(?<specifier>[^"'\n]+)\k<quote>/gu

/** Static `import … from '…'` imports with names. */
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
