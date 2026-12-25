import type { Checkout } from './checkout.ts'
import { defineGuard, definePlacesGuard } from './guard.ts'
import { ancestors, componentFile, descendants, place, screenTags, type Tag, tagsOf } from './template.ts'

/* Сами фокус не берут. Остальные компоненты за клавиатуру отвечают сами, а чем станет `<component>`, шаблон не говорит. */
const PASSIVE = /^(?!component$)(?:[a-z][\w-]*|U(?:Alert|Avatar|Badge|Card|Chip|Empty|Icon|Skeleton|User))$/u
const REACHABLE =
  /^(?:a|button|input|label|select|summary|textarea|NuxtLink|U(?:Button|Checkbox|Input|Link|RadioGroup|Select|Slider|Switch|Tabs|Textarea|ToggleGroup)\w*)$/u

function isMouseOnly(tag: Tag): boolean {
  const click = tag.events.get('click')
  if (click === undefined || click.code === '' || !PASSIVE.test(tag.name) || REACHABLE.test(tag.name)) return false
  /* `.self` — щелчок мимо содержимого, `as` — на деле другой тег, а у своей роли и клавиши свои. */
  if (click.modifiers.includes('self') || ['as', 'role'].some((name) => tag.props.has(name))) return false
  /* Рядом есть настоящая кнопка, поле или ссылка: щелчок только расширяет её. */
  const isReachable = ({ name, props }: Tag): boolean => REACHABLE.test(name) || props.has('to')
  return !ancestors(tag).some(isReachable) && !descendants(tag).some(isReachable)
}

/** На `div`, `UBadge` и `UIcon` фокус не встаёт: действие по щелчку остаётся только мыши и пальцу. */
export const keyboardClicksGuard = definePlacesGuard('Щелчки', 'нажать можно и с клавиатуры', (project) =>
  screenTags(project)
    .filter(isMouseOnly)
    .map((tag) => `${place(tag)}: @click на <${tag.name}> с клавиатуры не нажать — UButton или UButton вокруг`),
)

const NATIVE = /^(?:input|select|textarea|U(?:Input|InputMenu|InputNumber|Select|SelectMenu|Textarea))$/u

/* Поле, которое браузер проверит сам. */
function hasNativeRule({ name, props }: Tag): boolean {
  if (!NATIVE.test(name) || (props.has('disabled') && ['', 'true'].includes(props.get('disabled') ?? ''))) return false
  return /^(?:email|url)$/u.test(props.get('type') ?? '') || props.has('required') || props.has('pattern')
}

/** Теги внутри, вместе с содержимым своих компонентов. */
function contentOf(project: Checkout, tag: Tag, seen: readonly string[] = []): Tag[] {
  return [...descendants(tag)].flatMap((child) => {
    const own = componentFile(project, child)
    if (own === undefined || seen.includes(own)) return [child]
    const roots = tagsOf(project, own).filter(({ parent }) => parent === undefined)
    return [child, ...roots, ...roots.flatMap((root) => contentOf(project, root, [...seen, own]))]
  })
}

/** Без `novalidate` раньше схемы отказывает браузер: своей подсказкой, на своём языке, и слов схемы человек не видит. */
export const formWordsGuard = definePlacesGuard('Слова формы', 'отказывает схема, а не браузер', (project) =>
  screenTags(project)
    .filter(({ name, props }) => name === 'UForm' && props.has('schema') && !props.has('novalidate'))
    .filter((form) => contentOf(project, form).some(hasNativeRule))
    .map((form) => `${place(form)}: <UForm> без novalidate, а поле внутри проверяет браузер`),
)

/** Файл не того типа площадка `UFileUpload` при перетаскивании отбрасывает молча. */
export const rejectedFilesGuard = definePlacesGuard('Чужие файлы', 'об отвергнутом файле сказано', (project) =>
  screenTags(project)
    .filter(
      ({ name, props, events, children, slot, hasSpread }) =>
        name === 'UFileUpload' &&
        !['*', undefined].includes(props.get('accept')) &&
        props.get('dropzone') !== 'false' &&
        !events.has('reject') &&
        !hasSpread &&
        /* Со своей разметкой площадки нет: это кнопка выбора. */
        slot === undefined &&
        children.every((child) => typeof child !== 'string' && ![undefined, 'default'].includes(child.slot)),
    )
    .map((tag) => `${place(tag)}: <UFileUpload accept> без @reject — брошенный чужой файл пропадёт молча`),
)

const ERROR_PAGE = 'app/error.vue'

/** Текст 404 у Nuxt и `message` упавшего кода — английские и человеку ничего не объясняют. */
export const errorPageGuard = defineGuard('Страница ошибки', (project) => ({
  'слова на ней свои'() {
    if (project.files('app/**/*.vue').length === 0) return []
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
    /* `failureText` пропускает только слова своих отказов; без него свои нужны и упавшему коду, а это 500. */
    return isRaw && !/\bfailureText\(|(?<![-\w])500\b/u.test(text)
      ? [`${ERROR_PAGE}: показан текст самой ошибки — failureText(error, { fallback }) из /errors и свои слова у 404`]
      : []
  },
}))
