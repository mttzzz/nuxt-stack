import type ru from './ru.ts'

export default {
  unfinished: 'You have not finished here.',
  unfinishedAbout: (words) => `You have not finished: “${words}”`,
  bringBack: 'Bring it back',
  drop: 'Discard',
  sent: 'You have already sent this. Check whether it was saved.',
  understood: 'Got it',
  returned: 'We brought back what you had entered.',
  partly: 'Not all you had entered came back: check the fields.',
  files: (names) => `Choose the files again: ${names}.`,
  outdated: 'Some fields have been changed since, so we left them alone.',
  insist: 'Put mine back',
  undo: 'Discard what I entered',
  unsent: 'We brought back what you had entered. Check it and save.',
} satisfies typeof ru
