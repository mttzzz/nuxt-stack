import type ru from './ru.ts'

export default {
  kinds: {
    network: 'No connection. Try again',
    timeout: 'The server is not responding. Try again',
    unavailable: 'The service is unavailable. Try again in a minute',
    unauthorized: 'Your session has ended. Sign in again',
  },
  unknownOutcome: 'The connection was lost. We don’t know if it went through: check before you try again',
  timedOut: 'The server did not respond in time',

  signInFirst: 'Sign in first',
  notAllowed: 'You don’t have permission to do this',
  invalid: 'Something is filled in wrong',
  internal: 'Something went wrong on our side. Try again later.',
  exists: 'This record already exists',
  badCharacter: 'The request contains a character that is not allowed',

  refusals: {
    ACCOUNT_BANNED: 'Your account is blocked',
    SESSION_UNAVAILABLE: 'The service is temporarily unavailable. Try again in a minute',
    ROUTE_NOT_FOUND: 'There is no such address or method. If this page has been open for a while, reload it',
    BODY_TOO_LARGE: ({ limitMb }) =>
      limitMb === undefined
        ? 'The request is too large'
        : `The request is too large: the server accepts up to ${limitMb} MB`,
    STALE_RECORD: 'Someone else has changed this record. Reload the data and try again.',
    OPERATION_KEY_INVALID: 'Invalid operation key',
    OPERATION_RUNNING: 'This is still in progress. Please wait',
    OPERATION_UNKNOWN: 'We don’t know if it went through: check before you try again',
    OPERATION_KEY_REUSED: 'Different data has already been sent with this key',
    OPERATION_DONE: 'This has already been done',
    LIVE_UNAVAILABLE: 'Live updates are unavailable right now',
    RIGHTS_CHANGING: 'Access rights are being changed right now. Try again',
    READ_TOO_SLOW: 'The data is taking too long to load. Try again',
    STORAGE_UNAVAILABLE: 'File storage is temporarily unavailable. Try again',
  },
} satisfies typeof ru
