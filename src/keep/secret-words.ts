/* WHAT A SECRET IS CALLED, AND HOW IT LOOKS. Keys of somebody's service stand in plain text fields, so they are told by words: by the label, the
   hint and the name of a field, by the key in the state of a form. A word that means other things as well counts only with a companion: a code of
   a country, a key account and a limit of tokens are none. Better one field too few than a key in the storage. */

const WORDS = new RegExp(
  [
    /* A whole word of Latin letters. */
    String.raw`(?<![a-z])(?:secrets?|tokens?|pass|passwords?|passwd|passphrase|passcode|pwd|pin|otp|cvv|cvc|credentials?|cookies?|bearer|authorization|card ?number|webhook ?(?:url|address)|(?:api|access|secret|private|signing|signature|encryption|auth|license)[ -]?keys?|apikeys?)(?![a-z])`,
    /* Of Russian ones, with their endings: «ключевой», «секретарь» and «пинта» are other words. */
    String.raw`(?<!\p{L})(?:ключ(?:а|и|ей|у|ом|е)?(?!\p{L})|секрет(?!ар)|токен|парол|пин(?!\p{L})|куки(?!\p{L})|номер\p{L}* карт)`,
  ].join('|'),
  'iu',
)
const CODE = /(?<!\p{L})(?:код(?:а|ы|ом|у|е)?|codes?)(?!\p{L})/iu
const CODE_COMPANIONS =
  /(?:из|от|с) (?:письм|почт|смс|sms|приложени|сообщени|телеграм|telegram)|подтвержд|доступ|провер|одноразов|безопасн|активац|авториз|вход|verif|confirm|one[ -]?time|security|access|auth|sms|2fa|from (?:the )?(?:e-?mail|letter|message|app)/iu
const TOKENS = /токен\p{L}*|tokens?/giu
const AMOUNT = /limit|max|count|usage|number of|лимит|максимум|колич|число|сколько|расход/iu

/** `isNumber`: what stands there is an amount, and a number of tokens is no secret. */
export function isSecretPhrase(phrase: string, isNumber = false): boolean {
  const words = isNumber || AMOUNT.test(phrase) ? phrase.replaceAll(TOKENS, '') : phrase
  return WORDS.test(words) || /^\s*keys?\s*$/iu.test(words) || (CODE.test(words) && CODE_COMPANIONS.test(words))
}

/** `onecApiKey` in words. */
export const spoken = (name: string): string =>
  name.replaceAll(/(?<=[a-z\d])(?=[A-Z])/gu, ' ').replaceAll(/[_.-]/gu, ' ')

const PEM = /-----BEGIN /u
const PASSWORD_IN_ADDRESS = /:\/\/[^\s/:@]*:[^\s/@]+@/u
const AUTHORIZATION = /^\s*(?:bearer|basic) +\S{8,}/iu
/* A name of a file, of a model or of a page has its words apart; a key is one run. */
const RUN = /[a-z\d+]{20,}/giu

export function isSecretValue(value: string): boolean {
  if (PEM.test(value) || PASSWORD_IN_ADDRESS.test(value) || AUTHORIZATION.test(value)) return true
  if (value.length > 4096 || /\s/u.test(value.trim())) return false
  return (value.match(RUN) ?? []).some((run) => /[a-z]/iu.test(run) && /\d/u.test(run))
}
