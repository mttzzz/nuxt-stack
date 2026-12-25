/* Что умеет код, который выполняется на странице. Здесь только типы: их видит и проект, а DOM в его проверке может не быть. */

/** Одна неправильность на странице. */
export interface Finding {
  rule: string
  /** Место в разметке без текста, чисел и id, запрос или пара цветов; `страница` — беда не в элементе, а в ней самой. */
  kind: string
  /** Место узнаётся и без страницы: у элемента есть `data-testid`, он в меню, или это запрос либо пара цветов. */
  isShared: boolean
  /** Элемент словами: тег и то, что на нём написано. */
  where: string
  what: string
}

/** Поле или кнопка, до которой долистали. */
export interface Spot {
  /** Куда нажимать. */
  x: number
  y: number
  kind: string
  isShared: boolean
  /** Подпись: из неё человек узнаёт поле. */
  name: string
  text: string
  /** Набранное; у кнопки пусто. */
  value: string
  isInvalid: boolean
  /** Список, в котором ещё ничего не выбрано. */
  isUnset: boolean
  type: string
  role: string
  inputMode: string
  autocomplete: string
  isReadOnly: boolean
  maxLength: number
}

export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PageApi {
  /**
   * `test` — страница в том виде, в каком её оставил тест: уведомления и загрузка на ней законны; `open` — открытая и готовая страница;
   * `layout` — только место на экране, `widths` — оно же вместе с порванными подписями.
   */
  measure: (what: 'test' | 'open' | 'layout' | 'widths') => Finding[]
  /** Контраст и имена, axe; `inside` — только последнее открытое окно с таким селектором. */
  axe: (inside?: string) => Promise<Finding[]>
  /** The height of a window in which nothing on the page has to be scrolled. */
  fullHeight: () => number
  /** Доводит до конца всё, что двигается: мерить нужно то, что останется на экране. */
  finishAnimations: () => void
  /** Маршрут открытой страницы, как он записан в роутере; без роутера — путь. */
  route: () => string

  /** Вместо страницы — экран ошибки приложения: чем она упала. */
  crash: () => string | undefined
  /** Страница стоит: шрифты на месте, заготовок нет, слова появились. */
  isReady: () => boolean
  /** Портал без переключателя тем остаётся при своей. */
  setTheme: (theme: 'light' | 'dark') => void
  /** Строки текста на экране. */
  lines: () => string[]
  isLoading: () => boolean

  /** Маршруты сборки, кроме перенаправлений. */
  routes: () => string[]
  /** Маршрут адреса; такой страницы нет — `undefined`. */
  resolve: (path: string) => string | undefined
  /** Ссылки внутри портала и маршруты, на которые они ведут. */
  links: (inside?: string) => [route: string, path: string][]
  push: (path: string) => Promise<void>

  /** Подписи видимых и доступных элементов; `isShell` — в меню или шапке, на каждой странице те же. */
  names: (selector: string) => { name: string; isShell: boolean }[]
  /** Листает до видимого элемента с этим номером. */
  spot: (selector: string, index: number) => Spot | undefined
  /** На вкладку вернулись. */
  comeBack: () => void

  /** Кнопка, которой отправляют форму: её номер среди `buttons`. */
  submit: (buttons: string, words: string) => number
  /** На кнопке с такой подписью крутится значок, доступна она или нет. */
  isBusy: (buttons: string, name: string) => boolean
  /** Открытые списки, меню и окна. */
  popups: () => Edges[]
  /** Закреплённое при прокрутке: сколько съело и что видно в щели над ним. */
  stickies: () => Finding[]
  /** Прозрачная пустота вокруг уведомления с такими словами ловит нажатия, предназначенные странице. */
  toastBand: (words: string) => Finding | undefined

  /** Ставит вместо клавиатуры телефона подставную: `visualViewport` слушается `keyboard`. */
  fakeKeyboard: () => void
  /** Сколько пикселей окна осталось над клавиатурой; `null` — её закрыли. */
  keyboard: (visible: number | null) => void
  /** Поле в фокусе ушло под клавиатуру: где оно. */
  hiddenField: (visible: number) => string | undefined
  /** Leaves the field in focus, as a tap outside of it does. */
  leave: () => void
  /** Addresses of failed reads that the project has marked as silent about their failure. */
  silentReads: () => string[]

  /** Правила, для которых есть нарочная поломка. */
  plants: () => string[]
  /** Вставляет поломку в тело открытой страницы. */
  plant: (rule: string) => void
  unplant: () => void
}
