import type ru from './ru.ts'

export default {
  email: 'Email',
  getCode: 'Get a code',
  sentTo: (address) => `We sent a code to ${address}`,
  codeHint: 'No email? Check your spam folder',
  signIn: 'Sign in',
  otherEmail: 'Use another email',
  sendAgain: 'Send again',
  againInSeconds: (seconds) => `Send again in ${seconds} s`,
  againInMinutes: (minutes) => `Send again in ${minutes} min`,
  againInHours: (hours) => `Send again in ${hours} h`,
  slow: 'This is taking longer than usual. Wait or',
  reload: 'reload the page',

  failed: { email: 'Couldn’t send the code', code: 'Couldn’t sign you in' },
  tooOften: 'Too many requests. Try again later',
  codes: {
    INVALID_EMAIL: 'Check the email address: there is a mistake in it',
    INVALID_OTP: 'Wrong code',
    OTP_EXPIRED: 'The code has expired. Get a new one',
    TOO_MANY_ATTEMPTS: 'Too many attempts. Get a new code',
    BANNED_USER: 'This user has been deactivated',
  },
  refusals: {
    CODE_QUOTA_EXCEEDED: 'Too many codes requested for this address. Try again later',
    EMAIL_NOT_ALLOWED: 'We don’t have this email address. Check it for typos or ask your administrator for access',
  },
} satisfies typeof ru
