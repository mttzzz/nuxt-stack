/* СБОЙ ЧАНКА, БЕЗ КОТОРОГО СТРАНИЦА РАБОТАЕТ. О каждом упавшем `import()` Vite объявляет событием окна, и по нему вкладку перезагружают
   deploy guard и сам Nuxt. Свой сбой узнаётся только по самой ошибке: Safari не называет в ней файл, а `import()` отдаёт её после события.
   Поэтому, пока чанк грузится, событие придержано: своё не уходит никому, чужое — всем, кому шло. Перехвачена сама отправка: слушатель
   окна здесь не первый, и Chromium не пускает вперёд даже `capture`. */

/* Своя ошибка доходит от события до вызвавшего за пару шагов очереди микрозадач; здесь с запасом. Не таймер: до него страница успела бы
   ответить на свой сбой сама. */
const STEPS = 10

/** `import()`, о сбое которого узнаёт только вызвавший. */
export async function importQuietly<T>(load: () => Promise<T>): Promise<T> {
  const dispatch = window.dispatchEvent.bind(window)
  let failure: unknown

  window.dispatchEvent = (event: Event & { payload?: unknown }) => {
    const pass = (): boolean => dispatch(event)
    /* Стиль ждать не может: Nuxt отвечает на такое событие сразу, чтобы страница открылась и без него. */
    if (event.type !== 'vite:preloadError' || String(event.payload).includes('preload CSS')) return pass()
    let steps = 0
    function step(): void {
      if ((steps += 1) < STEPS) queueMicrotask(step)
      else if (event.payload !== failure) pass()
    }
    step()
    return true
  }
  try {
    return await load()
  } catch (error) {
    failure = error
    throw error
  } finally {
    window.dispatchEvent = dispatch
  }
}
