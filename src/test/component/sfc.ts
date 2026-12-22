/* `.vue` так, как его собирает Nuxt: сначала compiler-sfc, потом авто-импорты и компоненты поверх готового кода. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'

import type * as compilerSfc from 'vue/compiler-sfc'

import type { ProjectComponent } from './nuxt.ts'

export type Compiler = typeof compilerSfc

/* Компилятору типов из соседних файлов (`defineProps<Props>()`) нужна файловая система. */
const TYPE_FILES = {
  fileExists: existsSync,
  readFile: (file: string) => readFileSync(file, 'utf8'),
  realpath: (file: string) => realpathSync(file),
}

export function compileSfc(compiler: Compiler, path: string, source: string): string {
  const { descriptor, errors } = compiler.parse(source, { filename: path })
  if (errors.length > 0) throw new Error(`${path}: ${errors.map((error) => error.message).join('; ')}`)
  const id = createHash('sha256').update(path).digest('hex').slice(0, 8)
  const { script, scriptSetup, template } = descriptor
  const compiled =
    script === null && scriptSetup === null
      ? undefined
      : compiler.compileScript(descriptor, { id, inlineTemplate: true, genDefaultAs: '_sfc_main', fs: TYPE_FILES })
  let code = compiled?.content ?? 'const _sfc_main = {}'
  /* Шаблон к `<script setup>` compileScript уже встроил. */
  if (template !== null && scriptSetup === null) {
    const render = compiler.compileTemplate({
      source: template.content,
      filename: path,
      id,
      compilerOptions: {
        bindingMetadata: compiled?.bindings,
        expressionPlugins: script?.lang === 'ts' ? ['typescript'] : [],
      },
    })
    if (render.errors.length > 0) throw new Error(`${path}: ${render.errors.map(String).join('; ')}`)
    code += `\n${render.code.replace(/^export (?=function render)/mu, '')}\n_sfc_main.render = render`
  }
  return `${code}\n_sfc_main.__file = ${JSON.stringify(path)}\nexport default _sfc_main`
}

const pascalCase = (tag: string): string =>
  tag
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')

/**
 * `resolveComponent('Name')` компонентов проекта получает импорт, как в сборке Nuxt. Зарегистрированный тестом (`global.components`,
 * заглушки test-utils) по-прежнему главнее.
 */
export function linkComponents(code: string, components: ReadonlyMap<string, ProjectComponent>): string {
  const imports = new Map<string, string>()
  const linked = code.replaceAll(
    /(?<![\w$.])_?resolveComponent\(\s*(?<quote>["'`])(?<tag>[\w$-]+)\k<quote>(?:\s*,[^)]*)?\)/gu,
    (call: string, _quote: string, tag: string) => {
      const component = components.get(tag) ?? components.get(pascalCase(tag))
      if (component === undefined) return call
      const local = `__component_${tag.replaceAll('-', '_')}`
      imports.set(local, `import { ${component.member} as ${local} } from ${JSON.stringify(component.path)}`)
      return `__pickComponent(${JSON.stringify(tag)}, ${local})`
    },
  )
  if (imports.size === 0) return linked
  return [
    "import { resolveDynamicComponent as __resolveRegistered } from 'vue'",
    ...imports.values(),
    'const __pickComponent = (name: string, own: unknown) => {',
    '  const registered = __resolveRegistered(name)',
    "  return typeof registered === 'string' ? own : registered",
    '}',
    linked,
  ].join('\n')
}
