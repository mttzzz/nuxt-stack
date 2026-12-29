import type ru from './ru.ts'

export default {
  start: {
    label: 'Loading',
    slow: 'This is taking longer than usual. Wait or <a href="">reload the page</a>.',
  },
  deadLoad: {
    loading: 'Loading the page…',
    failed: 'The page didn’t load',
    check: 'Check your internet connection and tap “Reload”.',
    reload: 'Reload',
  },
  oldBrowser: {
    ios: 'This version of iOS is too old',
    browser: 'This browser is too old',
    updateIos:
      'You need iOS 16.4 or later: Settings → General → Software Update. Another browser on this device won’t help.',
    noUpdate: 'If there is no update, copy the link and open it on a computer.',
    updateBrowser: 'Update your browser or open this link in another one.',
    address: 'Page address',
    copy: 'Copy the link',
    copied: 'Link copied',
    notCopied: 'Couldn’t copy. Select the address by hand',
  },
} satisfies typeof ru
