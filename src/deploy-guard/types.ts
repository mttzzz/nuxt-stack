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
  /** Пути файлов с хешем в имени, им `Cache-Control: immutable`. Список заменяет значение по умолчанию — `['/_nuxt/']`. */
  immutablePrefixes?: string[]
}
