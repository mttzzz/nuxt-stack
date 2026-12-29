import type ru from './ru.ts'

export default {
  disputedShown:
    'Someone changed the same fields while you were editing. The new value is shown under the field: use it, or save again to keep yours.',
  disputed:
    'Someone changed the same fields while you were editing. Save again to keep yours, or reopen the form to see the new values.',

  blank: 'empty',
  isTaken: 'The new value is in the field',
  changed: 'This field was changed while you were editing',
  theirs: (value) => `New value: ${value}`,
  restore: 'Restore mine',
  show: 'Show the new one',
  take: 'Use it',
} satisfies typeof ru
