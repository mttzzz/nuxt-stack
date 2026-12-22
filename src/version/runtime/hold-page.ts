/* Полная загрузка на переходе — только когда прежней страницы уже нет. Пока она смонтирована, после её гарда ухода тот же вопрос задал
   бы её `beforeunload`, и «Остаться» уже ничего не спасло бы: маршрут сменён. Поэтому вместо новой страницы роутер рисует пустышку:
   прежняя размонтируется, а новая не мигает и не шлёт своих запросов — это сделает новый документ. */
import { type Component, defineComponent, h, onMounted, onUnmounted, shallowRef } from 'vue'

/* Что нужно от маршрута; `vue-router` пакет в зависимостях не объявляет. */
interface Route {
  matched: readonly { components?: Record<string, unknown> | null | undefined }[]
}

/* Документ всё ещё здесь: сервер не отвечает или человек отменил уход в диалоге чужого `beforeunload`. Тогда страницу показываем. */
const STAYED_MS = 5_000

/** Зовётся из `afterEach`: маршрут уже сменён, а отрисовки ещё не было. */
export function holdPage(to: Route, from: Route, leave: () => void): void {
  /* Первый уровень, который сменился; не сменился ни один (`/users/1` → `/users/2`) — самый вложенный. */
  const components = to.matched.at(to.matched.findIndex((record, index) => record !== from.matched[index]))?.components
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ленивую страницу роутер уже загрузил: гарды перехода пройдены */
  const page = components?.default as Component | undefined
  if (components === undefined || components === null || page === undefined) {
    leave()
    return
  }
  components.default = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const stayed = shallowRef(false)
      onMounted(() => {
        /* Таймер пропускает вперёд `unmounted` прежней страницы. */
        setTimeout(() => {
          leave()
          setTimeout(() => {
            stayed.value = true
          }, STAYED_MS)
        })
      })
      onUnmounted(() => {
        components.default = page
      })
      return () => (stayed.value ? h(page, attrs) : null)
    },
  })
}
