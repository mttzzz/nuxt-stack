/** Colors of the screen the guard draws before the app starts: the project's CSS is not there yet. */
export interface ScreenPalette {
  /** Background. */
  bg: string
  /** Text. */
  fg: string
  /** Note under the button, the text shown when loading takes long. */
  muted: string
  /** Heading, button background, loading dots. */
  accent: string
  /** Button text. */
  onAccent: string
  /** Border of the address field. */
  line: string
  /** Background of the address field. */
  fieldBg: string
}

export interface DeployGuardOptions {
  /**
   * Look of the loading screen and of the «Страница не загрузилась» and «Браузер устарел» screens. An unset
   * color comes from the neutral palette; CSS variables work too: `var(--my-bg, #fff)`.
   */
  theme?: {
    light?: Partial<ScreenPalette>
    dark?: Partial<ScreenPalette>
    /** App font family. The guard does not load the font file itself: if the project's CSS did not arrive,
     *  the screen uses the system font. */
    font?: string
  }
  /** How much visible time to wait for the app before reporting `app:load-timeout`. 0: do not watch. Default: 45 000. */
  loadTimeoutMs?: number
  /**
   * Paths of files with a hash in the name; they get `Cache-Control: immutable`. Adds to `/_nuxt/` and `/_fonts/`.
   */
  immutablePrefixes?: string[]
  /**
   * Public URL of the bucket the rollout publishes chunks to: `https://my-app.fra1.digitaloceanspaces.com`.
   * The server serves files of past builds that are no longer in the image from there. Not needed with a CDN:
   * the server gets them from `app.cdnURL`.
   */
  oldChunksFrom?: string
}
