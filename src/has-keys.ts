/** There are keys to type with: a computer, or a tablet with a keyboard, which has a pointer of its own. On a finger's screen a focus nobody asked for
 *  raises the keys over what was opened. */
export const hasKeys = (): boolean =>
  typeof matchMedia === 'undefined' ||
  !matchMedia('(pointer: coarse)').matches ||
  matchMedia('(any-pointer: fine)').matches
