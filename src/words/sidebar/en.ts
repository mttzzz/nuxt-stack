import type ru from './ru.ts'

export default {
  expand: 'Expand menu',
  collapse: 'Collapse menu',
  light: 'Light theme',
  dark: 'Dark theme',
  visitAs: 'Viewing as',
  back: 'Back to my account',
  exit: 'Sign out',
  backFailed: 'Couldn’t go back',
  exitFailed: 'Couldn’t sign out',
  tryAgain: 'Try again',
  profileOf: (name: string) => `Profile: ${name}`,
} satisfies typeof ru
