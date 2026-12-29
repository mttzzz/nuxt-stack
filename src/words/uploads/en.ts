import type ru from './ru.ts'

export default {
  language: 'en-US',

  file: (name) => `The file “${name}”`,
  needs: (formats) => `won’t work here. Allowed: ${formats}`,
  isEmpty: 'is empty',
  isTooLarge: (maxMb) => `is larger than ${maxMb} MB`,
  failed: 'didn’t upload. Try again',
  noFacts: 'The name, size or type of the file is missing',
  alreadySaved: 'These files are already saved. Reload the page to see where',
  wrongSize: 'The file is not the size it was announced with',
  interrupted: 'The upload was interrupted',
} satisfies typeof ru
