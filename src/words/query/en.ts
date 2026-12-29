import type ru from './ru.ts'

export default {
  language: 'en-US',
  slow: 'The server is taking longer than usual',
  failed: 'Couldn’t load the data',
  partial: 'Some of the data didn’t load',
  stale: (since) => `The data has not been updated since ${since}`,
  offline: 'You’re offline. We’ll load it when the connection is back.',
  waiting: 'Still waiting. You can ask again.',
  notEmpty: 'This doesn’t mean there is none. We’ll keep trying.',
  again: 'Try again',
} satisfies typeof ru
