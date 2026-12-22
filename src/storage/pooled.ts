import { rootCauseMessage } from '../postgres/root-cause.ts'

/** Обход пулом фиксированной ширины: следующий элемент берёт тот, кто освободился. `Promise.all` по всему списку выслал бы тысячу
 *  запросов разом и упёрся в лимиты хранилища. */
export async function forEachPooled<T>(
  items: readonly T[],
  width: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  /* Итератор один на всех, а `fromAsync` берёт из него следующий элемент, закончив с предыдущим. */
  const queue = items.values()
  await Promise.all(Array.from({ length: width }, () => Array.fromAsync(queue, (item) => run(item))))
}

/** То же, но отказ на одном элементе не останавливает остальные: ошибка одна на всех, в конце. `what` — начало её текста. */
export async function settlePooled<T>(
  what: string,
  items: readonly T[],
  width: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  const failures: unknown[] = []
  await forEachPooled(items, width, async (item) => {
    try {
      await run(item)
    } catch (error) {
      failures.push(error)
    }
  })
  if (failures.length > 0) {
    const share = `${String(failures.length)} из ${String(items.length)}`
    throw new AggregateError(
      failures,
      `${what}: не удалось ${share}, первая причина — ${rootCauseMessage(failures[0])}`,
    )
  }
}
