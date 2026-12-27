/* THE INITIALS AND THE TINT OF A PERSON WITHOUT A PICTURE. Pure: no Vue, no DOM. */

import { avatarAt, SMALL } from './types.ts'

/** Eight grounds for white letters, each at least 4.5 : 1 against them. */
export const TINTS = ['#5856D6', '#0A6EE0', '#0E7C8C', '#1C7D3F', '#9A5F06', '#C2501F', '#C7365F', '#6B6B73'] as const

/* One spelling of a name: a person keeps their colour and letters whatever the spaces and the composition of «й». */
const spelled = (name: string): string => name.normalize('NFC').trim().replace(/\s+/gu, ' ')

const EMAIL = /^[^\s@]+@[^\s@]+$/u
const LETTER = /\p{L}/u
const encoder = new TextEncoder()

/** The capital first letters of the first two words of a name; of an e-mail, of its part before `@`. Empty when there is no letter. */
export function initialsOf(name: string): string {
  const text = spelled(name)
  const words = EMAIL.test(text) ? text.slice(0, text.indexOf('@')).split(/[._+-]+/u) : text.split(' ')
  return words
    .flatMap((word) => LETTER.exec(word)?.[0].toUpperCase() ?? [])
    .slice(0, 2)
    .join('')
}

/** The person's colour: FNV-1a over the UTF-8 bytes of the name picks one of `TINTS`. */
export function tintOf(name: string): string {
  let hash = 0x81_1c_9d_c5
  for (const byte of encoder.encode(spelled(name))) hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0
  return TINTS[hash % TINTS.length]!
}

/** What `avatarProps` answers: props of a `UAvatar`. */
export interface AvatarProps {
  src?: string
  loading?: 'lazy'
  alt: string
  text: string
  style?: { backgroundColor: string }
  ui?: { fallback: string }
}

/** The person for a component that draws a `UAvatar` by itself and takes only its props, such as the menu of mentions of the editor: the
 *  small copy, else the initials on the person's colour. */
export function avatarProps(name: string, image?: string | null): AvatarProps {
  const src = avatarAt(image, SMALL / 2)
  const words = { alt: '', text: initialsOf(name) }
  return src === undefined
    ? { ...words, style: { backgroundColor: tintOf(name) }, ui: { fallback: 'text-white' } }
    : { ...words, src, loading: 'lazy' }
}
