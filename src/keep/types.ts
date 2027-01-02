/** What a reload of the page has left of somebody's work, and what can be done with it. */
export interface KeptWork {
  /** Something typed here waits for an answer: nothing of it is in the fields until `bringBack`. With `isSent` it is what was sent. */
  readonly isOffered: boolean
  /** The first words of it, to tell where it belongs. */
  readonly excerpt: string
  /** It is in the fields again, and nobody has thrown it away or saved it yet. */
  readonly isReturned: boolean
  /** It was being sent when the page left, and no answer has come: it may have been written. Stays so once it is brought back. */
  readonly isSent: boolean
  /** Some of it did not come back: a secret, a field the new version has changed. */
  readonly hasGaps: boolean
  /** Labels of the fields to enter again, where all of them are known. */
  readonly missing: readonly string[]
  /** Names of the files to choose again. */
  readonly files: readonly string[]
  /** Fields that hold something else since: they were left alone. `useEditForm` shows such a field as a dispute instead. */
  readonly isOutdated: boolean
  /** Puts what waits into the fields. */
  bringBack: () => void
  /** Puts what was typed into the fields of `isOutdated` too. */
  insist: () => void
  /** Throws away what waits or has come back; what was typed after that stays. */
  undo: () => void
  /** The person has read the rest. */
  understood: () => void
  /**
   * The package is reloading the page, and all that stands here will come back: no need to ask «leave the page?». `false` for a reload by the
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

/** `stack.keep`: what the project switches off. */
export interface KeepParts {
  /** Plain `UForm`. */
  forms?: false
  /** `useEditForm`. */
  edits?: false
  /** The place in what scrolls, `DataTable` included. */
  scroll?: false
}
