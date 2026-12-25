/* Components in tests: the project's own are imported from their files, as in the Nuxt build; third-party ones are left to the test. */
import type * as vue from 'vue'

import type { ProjectComponent } from './nuxt.ts'
import type { Compiler } from './sfc.ts'

const pascalCase = (tag: string): string =>
  tag
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')

/**
 * `resolveComponent('Name')` of project components gets an import, as in the Nuxt build. One registered by the test
 * (`global.components`, test-utils stubs) still takes precedence.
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

/**
 * `import { X } from '#components'` of the project's own component becomes an import of its file: the `#components` module
 * would load all of them in one go. Third-party ones stay in the module, and the test's `mock.module('#components', …)`
 * still applies to them.
 */
export function importProjectComponents(
  compiler: Compiler,
  code: string,
  components: ReadonlyMap<string, ProjectComponent>,
): string {
  if (!code.includes('#components')) return code
  const { program } = compiler.babelParse(code, { sourceType: 'module', plugins: ['typescript'] })
  let result = code
  /* From the end: a replacement does not shift the ones above it. */
  for (const node of program.body.toReversed()) {
    if (node.type !== 'ImportDeclaration' || node.source.value !== '#components' || node.importKind === 'type') continue
    const direct: string[] = []
    const rest: string[] = []
    for (const specifier of node.specifiers) {
      const name =
        specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type'
          ? undefined
          : specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value
      const component = name === undefined ? undefined : components.get(name)
      if (component === undefined) rest.push(code.slice(specifier.start ?? 0, specifier.end ?? 0))
      else
        direct.push(`import { ${component.member} as ${specifier.local.name} } from ${JSON.stringify(component.path)}`)
    }
    if (direct.length === 0) continue
    if (rest.length > 0) direct.push(`import { ${rest.join(', ')} } from '#components'`)
    result = `${result.slice(0, node.start ?? 0)}${direct.join('\n')}${result.slice(node.end ?? 0)}`
  }
  return result
}

/**
 * A library component from `#components`: its module exists only in the Nuxt build. Like one not linked in a template, it
 * uses the one registered by the test, and without it renders an element with its own name.
 */
export function libraryComponent(
  { defineComponent, getCurrentInstance, h, shallowRef }: typeof vue,
  name: string,
): vue.Component {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup(_props, { attrs, expose, slots }) {
      /* A `ref` to the component is a ref to the registered one: otherwise its methods and fields are not visible. */
      const inner = shallowRef<object | null>(null)
      expose(
        new Proxy(
          {},
          {
            get: (_target, key) => (inner.value === null ? undefined : Reflect.get(inner.value, key)),
            has: (_target, key) => inner.value !== null && key in inner.value,
          },
        ),
      )
      /* Not `resolveDynamicComponent`: from inside a component with this name it would find that component itself. */
      const registry = getCurrentInstance()?.appContext.components
      return () => {
        const registered = registry?.[name]
        const props = { ...attrs, ref: inner }
        return registered === undefined ? h(name, props, slots.default?.()) : h(registered, props, slots)
      }
    },
  })
}
