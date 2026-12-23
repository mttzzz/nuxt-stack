/* Компоненты в тестах: свои подключаются файлом, как в сборке Nuxt, чужие остаются тесту. */
import type * as vue from 'vue'

import type { ProjectComponent } from './nuxt.ts'
import type { Compiler } from './sfc.ts'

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

/**
 * `import { X } from '#components'` своего компонента — в импорт его файла: модуль `#components` грузил бы все сразу. Чужие
 * остаются в модуле, и `mock.module('#components', …)` теста действует на них по-прежнему.
 */
export function importProjectComponents(
  compiler: Compiler,
  code: string,
  components: ReadonlyMap<string, ProjectComponent>,
): string {
  if (!code.includes('#components')) return code
  const { program } = compiler.babelParse(code, { sourceType: 'module', plugins: ['typescript'] })
  let result = code
  /* С конца: замена не сдвигает тех, что выше. */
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
 * Библиотечный компонент из `#components`: его модуль живёт только в сборке Nuxt. Как и неподключённый в шаблоне, он берёт
 * зарегистрированный тестом, а без него рисует элемент со своим именем.
 */
export function libraryComponent(
  { defineComponent, getCurrentInstance, h, shallowRef }: typeof vue,
  name: string,
): vue.Component {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup(_props, { attrs, expose, slots }) {
      /* `ref` на компонент — это ref на зарегистрированный: иначе его методов и полей не видно. */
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
      /* Не `resolveDynamicComponent`: изнутри компонента с этим именем он нашёл бы его самого. */
      const registry = getCurrentInstance()?.appContext.components
      return () => {
        const registered = registry?.[name]
        const props = { ...attrs, ref: inner }
        return registered === undefined ? h(name, props, slots.default?.()) : h(registered, props, slots)
      }
    },
  })
}
