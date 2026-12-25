/* СТРАНИЦА, ОДНА НА ВСЕХ ГОСТЕЙ: рисуется при первом запросе и живёт, пока жив процесс. Не на старте: у того же образа бывают роли без
   страниц, а готовность пода её ждать не должна. */

/* Дольше гость не ждёт: пустая оболочка с приложением у него уже была бы. Отрисовка при этом доделывается. */
const PATIENCE_MS = 1_000
/* Дольше страница не рисуется: она ждёт того, чего на сервере не будет. */
const LIMIT_MS = 10_000
/* Сломанную не рисуем заново на каждого гостя. */
const PAUSE_MS = 60_000

const after = (ms: number): Promise<undefined> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms, undefined).unref()
  })

/** Итог, если он успел за секунду. */
export const patiently = <T>(work: Promise<T>): Promise<T | undefined> => Promise.race([work, after(PATIENCE_MS)])

/**
 * Возвращает готовую страницу, а пока её нет — `undefined`. Первые запросы ждут одну отрисовку и одну на всех секунду: кто пришёл позже, уходит
 * сразу. `onFailure` получает сбой не чаще раза в минуту.
 */
export function storedPage(
  draw: () => Promise<string>,
  onFailure: (error: unknown) => void,
): () => Promise<string | undefined> {
  let page: string | undefined
  let drawing: Promise<string | undefined> | undefined

  async function store(): Promise<string | undefined> {
    try {
      page = await Promise.race([draw(), after(LIMIT_MS)])
      if (page === undefined) throw new Error(`страница не нарисовалась за ${String(LIMIT_MS / 1000)} с`)
    } catch (error) {
      onFailure(error)
      setTimeout(() => {
        drawing = undefined
      }, PAUSE_MS).unref()
    }
    return page
  }

  return async () => {
    if (page !== undefined) return page
    drawing ??= patiently(store())
    return drawing
  }
}
