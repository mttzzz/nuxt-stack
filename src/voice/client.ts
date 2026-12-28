/* WHAT A PORTAL AND THE PARTS IMPORT FROM THE TAB SIDE OF VOICE. No code of its own: a bundler puts a file that has any whole into the
   chunk of whoever imports from it, and a portal imports from here on every page (a plugin that calls `seedVoice`, its own search). What
   that takes is in `./every-page.ts`, what reads the summary in `./summary.ts`. */

export { answerOpenVoice, openVoice, seedVoice, voiceKeys } from './every-page.ts'
export {
  isNewsUnseen,
  newsAddress,
  newsAnchor,
  reachableNews,
  reachableTotal,
  request,
  useVoiceSeen,
  useVoiceSummary,
  type VoicePage,
  voicePageOf,
} from './summary.ts'
export type { VoiceAttachment, VoiceSummary } from './types.ts'
