/** Цвета экрана, который guard рисует до старта приложения: CSS проекта ещё нет. */
export interface ScreenPalette {
  /** Фон. */
  bg: string
  /** Текст. */
  fg: string
  /** Заметка под кнопкой. */
  muted: string
  /** Заголовок и фон кнопки. */
  accent: string
  /** Текст кнопки. */
  onAccent: string
  /** Рамка поля с адресом. */
  line: string
  /** Фон поля с адресом. */
  fieldBg: string
}

export interface DeployGuardOptions {
  /** Палитра экранов «Страница не загрузилась» и «Браузер устарел». Незаданный цвет — из нейтральной палитры. */
  theme?: {
    light?: Partial<ScreenPalette>
    dark?: Partial<ScreenPalette>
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
