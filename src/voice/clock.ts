/* The time of a recording in words. A module of its own: the line of the menu says it, and the menu is in the first screen. */

/** «0:42», «10:00». */
export const clockWords = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
