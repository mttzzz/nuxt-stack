import type { Checkout } from './checkout.ts'
import { definePlacesGuard } from './guard.ts'
import { ancestors, componentFile, place, screenTags, type Tag, tagsOf } from './template.ts'

const BUTTONS = new Set(['UButton', 'ULink', 'NuxtLink', 'a', 'button'])
const FIELDS = new Set([
  'UCheckbox',
  'UCheckboxGroup',
  'UInput',
  'UInputDate',
  'UInputMenu',
  'UInputNumber',
  'UInputTags',
  'UInputTime',
  'UPinInput',
  'URadioGroup',
  'USelect',
  'USelectMenu',
  'USlider',
  'USwitch',
  'UTextarea',
])
const WINDOWS = new Set(['UDrawer', 'UModal', 'USlideover'])

const NAME = ['aria-label', 'aria-labelledby', 'title']
/* Подсказку в пустом поле диктор тоже читает именем, а на `id` ссылается `<label for>`. */
const FIELD_NAME = [...NAME, 'id', 'label', 'legend', 'placeholder']
/* Сами слов не несут. */
const PICTURES = new Set(['Icon', 'UAvatar', 'UIcon', 'USkeleton', 'canvas', 'i', 'img', 'video'])
/* Своя форма по схеме или обёртка поля: тому, что лежит в её слоте, подпись ставит она. */
const SIGNS_FIELDS = /^(?!U[A-Z]).*(?:Form|Field)/u

const hasAny = ({ props }: Tag, names: readonly string[]): boolean => names.some((name) => props.get(name))
const hasSlot = ({ children }: Tag, slot: string): boolean =>
  children.some((child) => typeof child !== 'string' && child.slot === slot)
/* `hidden` убирает текст на телефоне и с экрана, и у диктора. */
const isHiddenOnPhone = (classes = ''): boolean => /(?:^|\s)(?:max-(?:sm|md|lg|xl):)?hidden(?=\s|$)/u.test(classes)

/** Есть ли в содержимом слова: `unknown` — их кладёт библиотечный компонент или тот, кто зовёт этот. */
type Words = 'none' | 'hidden' | 'unknown' | 'shown'
const ORDER: readonly Words[] = ['none', 'hidden', 'unknown', 'shown']
const most = (all: readonly Words[]): Words => ORDER.findLast((words) => all.includes(words)) ?? 'none'

function wordsIn(project: Checkout, nodes: readonly (Tag | string)[], seen: readonly string[] = []): Words {
  return most(
    nodes.map((node) => {
      if (typeof node === 'string') return 'shown'
      if (node.props.get('aria-hidden') === 'true') return 'none'
      if (hasAny(node, [...NAME, 'alt'])) return 'shown'
      if (PICTURES.has(node.name)) return 'none'

      const own = componentFile(project, node)
      const inside = [wordsIn(project, node.children, seen)]
      if (own !== undefined && !seen.includes(own)) {
        const roots = tagsOf(project, own).filter(({ parent }) => parent === undefined)
        inside.push(wordsIn(project, roots, [...seen, own]))
      } else if (own === undefined && (node.name === 'slot' || /^[A-Z]/u.test(node.name))) {
        inside.push('unknown')
      }
      const words = most(inside)
      return words !== 'none' && isHiddenOnPhone(node.props.get('class')) ? 'hidden' : words
    }),
  )
}

function buttonProblem(project: Checkout, tag: Tag): string | undefined {
  if (hasAny(tag, NAME)) return undefined
  let words = wordsIn(project, tag.children)
  if (tag.props.has('label')) {
    const classes = /\blabel\s*:\s*(?<quote>["'`])(?<text>.*?)\k<quote>/u.exec(tag.props.get('ui') ?? '')?.groups?.text
    words = isHiddenOnPhone(classes) ? 'hidden' : 'shown'
  }
  if (words === 'hidden') return 'на телефоне подпись спрятана вместе с именем — max-sm:sr-only вместо hidden'
  return words === 'none' ? 'из одного значка, имени нет — aria-label' : undefined
}

const isSigned = (tag: Tag): boolean =>
  hasAny(tag, FIELD_NAME) ||
  ['label', 'legend'].some((slot) => hasSlot(tag, slot)) ||
  ancestors(tag).some(
    (up) => up.name === 'label' || SIGNS_FIELDS.test(up.name) || hasAny(up, ['label']) || hasSlot(up, 'label'),
  )

/**
 * Имя, по которому диктор называет кнопку, ссылку, поле и окно, а тест их находит. Подсказка `UTooltip` именем не становится, а на телефоне её
 * нет вовсе.
 */
export const controlNamesGuard = definePlacesGuard(
  'Имена на экране',
  'у каждой кнопки, ссылки, поля и окна есть имя',
  (project) => {
    const tags = screenTags(project)
    const callers = Map.groupBy(tags, (tag) => componentFile(project, tag))
    /* Атрибуты ложатся на корень компонента, и назвать его может тот, кто его зовёт. */
    const isNamedOutside = (tag: Tag): boolean =>
      ancestors(tag).every(({ name }) => name === 'template') &&
      (callers.get(tag.file) ?? []).some(FIELDS.has(tag.name) ? isSigned : (caller) => hasAny(caller, NAME))

    return tags.flatMap((tag) => {
      let problem: string | undefined
      if (BUTTONS.has(tag.name)) problem = buttonProblem(project, tag)
      else if (FIELDS.has(tag.name) && !isSigned(tag)) problem = 'без подписи — UFormField label или aria-label'
      else if (WINDOWS.has(tag.name) && !hasAny(tag, NAME) && !hasSlot(tag, 'title')) problem = 'без названия — title'
      if (problem === undefined || tag.hasSpread || isNamedOutside(tag)) return []
      return [`${place(tag)}: <${tag.name}> ${problem}`]
    })
  },
)
