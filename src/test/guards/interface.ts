import type { Checkout } from './checkout.ts'
import { defineGuard, definePlacesGuard } from './guard.ts'
import { ancestors, componentFile, descendants, place, screenTags, type Tag, tagsOf } from './template.ts'

/* These do not take focus themselves. The other components handle the keyboard on their own,
   and the template does not say what `<component>` will become. */
const PASSIVE = /^(?!component$)(?:[a-z][\w-]*|U(?:Alert|Avatar|Badge|Card|Chip|Empty|Icon|Skeleton|User))$/u
const REACHABLE =
  /^(?:a|button|input|label|select|summary|textarea|NuxtLink|U(?:Button|Checkbox|Input|Link|RadioGroup|Select|Slider|Switch|Tabs|Textarea|ToggleGroup)\w*)$/u

function isMouseOnly(tag: Tag): boolean {
  const click = tag.events.get('click')
  if (click === undefined || click.code === '' || !PASSIVE.test(tag.name) || REACHABLE.test(tag.name)) return false
  /* `.self` is a click outside the content, `as` means it is really another tag, and a custom `role` comes with its own keys. */
  if (click.modifiers.includes('self') || ['as', 'role'].some((name) => tag.props.has(name))) return false
  /* A real button, field or link is nearby: the click only widens its clickable area. */
  const isReachable = ({ name, props }: Tag): boolean => REACHABLE.test(name) || props.has('to')
  return !ancestors(tag).some(isReachable) && !descendants(tag).some(isReachable)
}

/* A bare `popover` of a collapsed menu opens on hover. `{ mode: 'hover' }` spelled out is the project's own choice. */
const isHoverMenu = ({ name, props }: Tag): boolean =>
  name === 'UNavigationMenu' && props.has('popover') && ['', 'true'].includes(props.get('popover') ?? '')

/** `div`, `UBadge` and `UIcon` do not get focus: the click action is left to the mouse and finger only. A menu opened by hover is left to
 * the mouse alone. */
export const keyboardClicksGuard = definePlacesGuard('Щелчки', 'нажать можно и с клавиатуры', (project) =>
  screenTags(project).flatMap((tag) => {
    if (isMouseOnly(tag))
      return [`${place(tag)}: @click на <${tag.name}> с клавиатуры не нажать — UButton или UButton вокруг`]
    return isHoverMenu(tag)
      ? [
          `${place(tag)}: a collapsed <${tag.name} popover> opens on hover only — drop the prop, the package opens it by a press`,
        ]
      : []
  }),
)

const NATIVE = /^(?:input|select|textarea|U(?:Input|InputMenu|InputNumber|Select|SelectMenu|Textarea))$/u

/* A field that the browser will validate itself. */
function hasNativeRule({ name, props }: Tag): boolean {
  if (!NATIVE.test(name) || (props.has('disabled') && ['', 'true'].includes(props.get('disabled') ?? ''))) return false
  return /^(?:email|url)$/u.test(props.get('type') ?? '') || props.has('required') || props.has('pattern')
}

/** The tags inside, along with the contents of the project's own components. */
function contentOf(project: Checkout, tag: Tag, seen: readonly string[] = []): Tag[] {
  return [...descendants(tag)].flatMap((child) => {
    const own = componentFile(project, child)
    if (own === undefined || seen.includes(own)) return [child]
    const roots = tagsOf(project, own).filter(({ parent }) => parent === undefined)
    return [child, ...roots, ...roots.flatMap((root) => contentOf(project, root, [...seen, own]))]
  })
}

/** Without `novalidate` the browser rejects before the schema does: with its own tooltip,
 * in its own language, and the person never sees the schema's words. */
export const formWordsGuard = definePlacesGuard('Слова формы', 'отказывает схема, а не браузер', (project) =>
  screenTags(project)
    .filter(({ name, props }) => name === 'UForm' && props.has('schema') && !props.has('novalidate'))
    .filter((form) => contentOf(project, form).some(hasNativeRule))
    .map((form) => `${place(form)}: <UForm> без novalidate, а поле внутри проверяет браузер`),
)

/** The `UFileUpload` dropzone silently discards a dragged file of the wrong type. */
export const rejectedFilesGuard = definePlacesGuard('Чужие файлы', 'об отвергнутом файле сказано', (project) =>
  screenTags(project)
    .filter(
      ({ name, props, events, children, slot, hasSpread }) =>
        name === 'UFileUpload' &&
        !['*', undefined].includes(props.get('accept')) &&
        props.get('dropzone') !== 'false' &&
        !events.has('reject') &&
        !hasSpread &&
        /* With custom markup there is no dropzone: it is a file picker button. */
        slot === undefined &&
        children.every((child) => typeof child !== 'string' && ![undefined, 'default'].includes(child.slot)),
    )
    .map((tag) => `${place(tag)}: <UFileUpload accept> без @reject — брошенный чужой файл пропадёт молча`),
)

/* `search` taken from a list out of its object: `const { search } = useList(…)`, `const search = list.search`. */
const TAKEN_SEARCH =
  /\{[^{}]*(?<![\w$])search(?![\w$]|\s*:)[^{}]*\}\s*=\s*(?:use\w*List\w*|\w*[Ll]ist)\b|(?<![\w$])search\s*=\s*\w*[Ll]ist\.search\b/u

/* The package's own field keeps what is typed to itself, and `lazy` is how it is told to. */
const isSearchField = (project: Checkout, { name, file }: Tag): boolean =>
  new RegExp(`\\bimport ${name} from ['"]@mttzzz/nuxt-stack/search-field['"]`, 'u').test(project.source(file).code)

/* `<UInput v-model.lazy>` keeps the model old while the person types, and each re-render of the field, the answer's spinner included, writes
   it back over the typed text. A native `<input>` keeps the text. */
function isLazyListSearch(project: Checkout, tag: Tag): boolean {
  const { name, file, props, lazyModels } = tag
  if (!/^[A-Z]/u.test(name) || isSearchField(project, tag)) return false
  const isSpelled = /\blazy\s*:\s*true\b/u.test(props.get('model-modifiers') ?? '')
  return [...lazyModels, ...(isSpelled ? [props.get('v-model') ?? ''] : [])].some(
    (code) => code.endsWith('.search.value') || (code === 'search' && TAKEN_SEARCH.test(project.source(file).code)),
  )
}

export const listSearchGuard = definePlacesGuard('List search', 'typed text is not erased', (project) =>
  screenTags(project)
    .filter((tag) => isLazyListSearch(project, tag))
    .map(
      (tag) =>
        `${place(tag)}: <${tag.name}> v-model.lazy on a list's search erases what is typed when the field re-renders — take SearchField of @mttzzz/nuxt-stack/search-field, whose v-model.lazy keeps it (docs/tables.md)`,
    ),
)

const ERROR_PAGE = 'app/error.vue'

/** Nuxt's 404 text and the `message` of crashed code are in English and explain nothing to a person. */
export const errorPageGuard = defineGuard('Страница ошибки', (project) => ({
  'слова на ней свои'() {
    if (!project.exists(ERROR_PAGE)) return [`${ERROR_PAGE}: файла нет — человек увидит английскую страницу Nuxt`]
    const tags = tagsOf(project, ERROR_PAGE)
    const markup = tags.flatMap(({ props, children }) => [
      ...props.values(),
      ...children.filter((it) => typeof it === 'string'),
    ])
    const text = [project.source(ERROR_PAGE).code, ...markup].join('\n')
    const isRaw =
      /\berror\.(?:message|status(?:Message|Text))\b/u.test(text) ||
      tags.some(({ name, props }) => name === 'UError' && props.get('error') === 'error')
    /* Crashed code means a 500: with the project's own wording, for a 500 too, the only error text that reaches
       the screen is that of the project's own refusals. */
    return isRaw && !/(?<![-\w])500\b/u.test(text)
      ? [`${ERROR_PAGE}: показан текст самой ошибки — failureText(error, { fallback }) из /errors и свои слова у 404`]
      : []
  },
}))
