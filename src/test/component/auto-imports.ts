/* NUXT'S AUTO-IMPORTS in tests, by the parser of Vue's own compiler. Nuxt takes `unimport` with `oxc-parser` for this. In
   `bun test --isolate` that native addon keeps the globals of every test file alive, and a big suite takes gigabytes; and
   without a parser `unimport` guesses by regular expressions: it misses names and imports ones the file declares itself. */
import type { AutoImport } from './nuxt.ts'
import type { Compiler } from './sfc.ts'

type Program = Extract<Parameters<Compiler['walkIdentifiers']>[0], { type: 'Program' }>

/** Names the file declares or imports itself, at the top level. */
function declaredIn(compiler: Compiler, program: Program): string[] {
  return program.body.flatMap((node) => {
    if (node.type === 'ImportDeclaration') return node.specifiers.map(({ local }) => local.name)
    const isExport = node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration'
    const declaration = isExport ? node.declaration : node
    if (declaration?.type === 'VariableDeclaration') {
      return declaration.declarations.flatMap(({ id }) => compiler.extractIdentifiers(id).map(({ name }) => name))
    }
    return declaration && 'id' in declaration && declaration.id?.type === 'Identifier' ? [declaration.id.name] : []
  })
}

function statement({ name, from }: AutoImport, local: string): string {
  const what = name === '*' ? `* as ${local}` : name === 'default' ? local : `{ ${name} as ${local} }`
  return `import ${what} from ${JSON.stringify(from)}`
}

/** The code with the imports Nuxt would add. They go to the end: the lines of the file keep their numbers. */
export function injectAutoImports(compiler: Compiler, code: string, imports: ReadonlyMap<string, AutoImport>): string {
  const added = new Map<string, string>()

  /* In a template a name of the project comes as a field of the context: the context goes first, as in Nuxt. */
  const linked = code.replaceAll(/\b_ctx\.(?<name>[$\w]+)/gu, (field: string, name: string) => {
    const item = imports.get(name)
    if (item === undefined) return field
    added.set(`__auto_${name}`, statement(item, `__auto_${name}`))
    added.set('__auto_unref_', "import { unref as __auto_unref_ } from 'vue'")
    return `(${JSON.stringify(name)} in _ctx ? ${field} : __auto_unref_(__auto_${name}))`
  })

  /* What Babel only frowns at is not our business: Bun compiles the file next and says it better. */
  const options: Parameters<Compiler['babelParse']>[1] = {
    sourceType: 'module',
    plugins: ['typescript'],
    errorRecovery: true,
  }
  const parsed: unknown = compiler.babelParse(code, options).program
  /* Through `unknown`: a project may hold two copies of Babel's types, one for the parser and one for the walk. */
  const program = parsed as Program
  /* The walk looks into the first statement without asking whether there is one. */
  if (program.body.length === 0) return code

  /* The walk counts nested scopes in this object, so the names of the file itself come first. */
  const known: Record<string, number> = Object.create(null)
  for (const name of declaredIn(compiler, program)) known[name] = 1
  compiler.walkIdentifiers(
    program,
    ({ name }) => {
      const item = imports.get(name)
      if (item !== undefined) added.set(name, statement(item, name))
    },
    false,
    [],
    known,
  )
  return added.size === 0 ? linked : `${linked}\n${[...added.values()].join('\n')}\n`
}
