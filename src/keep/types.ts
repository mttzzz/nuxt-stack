/** What a reload of the page has brought back. */
export interface KeptWork {
  /** What was typed or chosen before the reload is back, and nobody has thrown it away or saved it yet. */
  readonly isReturned: boolean
  /** Some of it did not come back: a secret, a file, a field the new version has changed. */
  readonly hasGaps: boolean
  /** Names of the files to choose again. */
  readonly files: readonly string[]
  /** Fields that hold something else since: they were left alone. `useEditForm` shows such a field as a dispute instead. */
  readonly isOutdated: boolean
  /** It was being sent when the page left: it may have been written already. */
  readonly isUnsure: boolean
  /** Puts what was typed into the fields of `isOutdated`. */
  insist: () => void
  /** Throws away what has come back. */
  undo: () => void
  /**
   * The package is reloading the page, and what stands here will come back: no need to ask «leave the page?». `false` for a reload by the
   * browser too: nobody can tell it from closing the tab, where everything is lost.
   */
  isKept: () => boolean
}

/** What of it is kept, where the package decides wrongly by itself. */
export interface KeepFields<Name extends string = string> {
  /** Fields that never get into the storage of the browser: salaries, bank keys. */
  never?: readonly Name[]
  /** Fields the package takes for a secret by their name or label, and they are none. */
  always?: readonly Name[]
}
