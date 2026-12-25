/* `.vue` the way Nuxt builds it: compiler-sfc first, then auto-imports and components over the compiled code. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'

import type * as compilerSfc from 'vue/compiler-sfc'

export type Compiler = typeof compilerSfc

/* The compiler needs a file system for types from neighboring files (`defineProps<Props>()`). */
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
  /* With `<script setup>`, compileScript has already inlined the template. */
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
