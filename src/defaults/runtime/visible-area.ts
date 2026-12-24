/* ВИДИМАЯ ЧАСТЬ СТРАНИЦЫ, ПОКА ОТКРЫТА ЭКРАННАЯ КЛАВИАТУРА. Телефон кладёт её поверх страницы и сдвигает страницу вверх, пока поле не
   окажется на виду: шапка уходит за край. Высота самой страницы не меняется, о сдвиге знает только `visualViewport`. */

export interface VisibleArea {
  /** Где начинается видимая часть, px от верха страницы. */
  top: number
  height: number
}

/* Меньшая разница — округление, а не клавиатура; полоса подсказок внешней клавиатуры выше. */
const SLACK_PX = 20

/* Приложение с экрана «Домой» на iPhone, которое хоть раз повернули, до перезапуска называет закрытой одну полоску над клавишами: 68 px
   вместо 369 (iOS 27.3). Верной высоты в странице взять неоткуда, поэтому помним ту, что была до поворота. */
const KEYS_BAR_PX = 100

/* Шапка и поле. На меньшем (вкладка Safari лёжа — 44 px) каркас спрятал бы поле под шапку: пусть страницу к нему двигает телефон. */
const LEAST_PX = 100

/* Если до поворота клавиатуру не открывали. С запасом: просвет над клавишами лучше закрытого поля. */
const KEYBOARD_PX = { upright: 400, sideways: 240 }

export type SeenViewport = Pick<VisualViewport, 'width' | 'height' | 'offsetTop' | 'scale'>

/** Сколько px закрывала клавиатура при этой ширине окна. */
export type KeyboardMemory = Readonly<Record<string, number>>

const coveredOf = (viewport: SeenViewport, pageHeight: number): number => pageHeight - Math.round(viewport.height)

/** Память с новым замером; прежняя — если закрыта не клавиатура или высота та же. */
export function rememberKeyboard(memory: KeyboardMemory, viewport: SeenViewport, pageHeight: number): KeyboardMemory {
  const covered = coveredOf(viewport, pageHeight)
  const width = Math.round(viewport.width)
  return covered > KEYS_BAR_PX && memory[width] !== covered ? { ...memory, [width]: covered } : memory
}

/** `null` — видна вся страница или человек приблизил её щипком и двигает сам. `turned` — память повёрнутого iPhone. */
export function visibleAreaOf(viewport: SeenViewport, pageHeight: number, turned?: KeyboardMemory): VisibleArea | null {
  if (Math.abs(viewport.scale - 1) > 0.01) return null
  const top = Math.max(0, Math.round(viewport.offsetTop))
  const covered = coveredOf(viewport, pageHeight)
  if (pageHeight - covered < LEAST_PX) return null
  if (covered <= SLACK_PX) return top > 1 ? { top, height: pageHeight - covered } : null
  if (turned === undefined || covered > KEYS_BAR_PX) return { top, height: pageHeight - covered }
  const usual = pageHeight > viewport.width ? KEYBOARD_PX.upright : KEYBOARD_PX.sideways
  return { top, height: pageHeight - (turned[Math.round(viewport.width)] ?? usual) }
}
