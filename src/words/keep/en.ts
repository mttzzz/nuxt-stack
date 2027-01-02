import type ru from './ru.ts'

export default {
  returned: 'We brought back what you had entered.',
  partly: 'We brought back part of what you had entered: check the fields.',
  files: (names) => `Choose the files again: ${names}.`,
  unsure: 'The form was already being sent: check whether it was saved.',
  outdated: 'Some fields have been changed since, so we left them alone.',
  insist: 'Put mine back',
  undo: 'Discard what I entered',
  unsent: 'We brought back what you had entered. Check it and save.',
} satisfies typeof ru
