/** Цвета экрана, который guard рисует до старта приложения: CSS проекта ещё нет. */
export interface ScreenPalette {
  /** Фон. */
  bg: string
  /** Текст. */
  fg: string
  /** Заметка под кнопкой, текст долгой загрузки. */
  muted: string
  /** Заголовок, фон кнопки, точки загрузки. */
  accent: string
  /** Текст кнопки. */
  onAccent: string
  /** Рамка поля с адресом. */
  line: string
  /** Фон поля с адресом. */
  fieldBg: string
}

export interface DeployGuardOptions {
  /**
   * Вид экрана загрузки и экранов «Страница не загрузилась» и «Браузер устарел». Незаданный цвет — из нейтральной палитры; годятся и
   * переменные CSS: `var(--my-bg, #fff)`.
   */
  theme?: {
    light?: Partial<ScreenPalette>
    dark?: Partial<ScreenPalette>
    /** Семейство шрифта приложения. Сам файл guard не грузит: если CSS проекта не доехал, экран рисует системный шрифт. */
    font?: string
  }
  /** Сколько видимого времени ждать приложение, прежде чем сообщить `app:load-timeout`. 0 — не следить. По умолчанию 45 000. */
  loadTimeoutMs?: number
  /**
   * Пути файлов с хешем в имени, им `Cache-Control: immutable`. Список заменяет значение по умолчанию — `['/_nuxt/']`, а с `oldChunksFrom`
   * дополняет `/_nuxt/` и `/_fonts/`.
   */
  immutablePrefixes?: string[]
  /**
   * Публичный адрес бакета, куда выкатка публикует чанки: `https://my-app.fra1.digitaloceanspaces.com`. Файлы прошлых сборок, которых в
   * образе уже нет, сервер отдаёт оттуда. Для проектов без CDN: с `app.cdnURL` вместе не задаётся.
   */
  oldChunksFrom?: string
}
