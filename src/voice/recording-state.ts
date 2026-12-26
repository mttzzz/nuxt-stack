/* A RECORDING THAT RUNS, as the line of the menu shows it: the menu is in the first screen, the recorder itself comes with the panel. */

import { shallowRef } from 'vue'

export interface RunningRecording {
  /** Whole seconds said so far. */
  seconds: number
  /** The message it will be attached to: a letter of the draft. */
  letter: object
}

export const recording = shallowRef<RunningRecording>()
