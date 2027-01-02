/* WHAT A SECRET IS CALLED, AND HOW IT LOOKS. Keys of somebody's service stand in plain text fields, so they are told by words: by the label, the
   hint and the name of a field, by the key in the state of a form. A word that means other things as well counts only with a companion: a code of
   a country, a key account and a limit of tokens are none. Better one field too few than a key in the storage. */

const WORDS = new RegExp(
  [
    /* A whole word of Latin letters. */
    String.raw`(?<![a-z])(?:secrets?|tokens?|pass|passwords?|passwd|passphrase|passcode|pwd|pin|otp|cvv|cvc|credentials?|cookies?|bearer|authorization|card ?number|webhook ?(?:url|address)|(?:sms|смс)[ -]?(?:code|код)|(?:api|access|secret|private|signing|signature|encryption|auth|license)[ -]?keys?|apikeys?)(?![a-z])`,
    /* Of Russian ones, with their endings: «ключевой», «секретарь» and «пинта» are other words. */
    String.raw`(?<!\p{L})(?:ключ(?:а|и|ей|у|ом|е)?(?!\p{L})|секрет(?!ар)|токен|парол|пин(?!\p{L})|куки(?!\p{L})|веб-?хук|номер\p{L}* (?:\p{L}+ )?карт|уч[её]тн\p{L}+ данн|данн\p{L}+ для (?:вход|доступ|авториз))`,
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
/* base64 has `/`, `-` or `_` inside, as a path and a name of a file do. In it letters and digits change places at every step. */
const MIXED_RUN = /[a-z\d+/=_-]{20,}/giu
const TURN = /(?<=[a-z])[A-Z\d]|(?<=[A-Z])\d|(?<=\d)[a-zA-Z]/gu
const TURNS = 0.25

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu

/* The number of an account is typed by hand, and is no key. */
const IBAN = /^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/u
const ACCOUNT = /iban|(?<!\p{L})сч[её]т|account/iu
function isIban(value: string): boolean {
  if (!IBAN.test(value)) return false
  let rest = 0
  for (const letter of value.slice(4) + value.slice(0, 4)) {
    const digits = Number.parseInt(letter, 36)
    rest = (rest * (digits > 9 ? 100 : 10) + digits) % 97
  }
  return rest === 1
}

/** `phrases`: what the field is called. */
export function isSecretValue(value: string, phrases: readonly string[] = []): boolean {
  if (PEM.test(value) || PASSWORD_IN_ADDRESS.test(value) || AUTHORIZATION.test(value)) return true
  const text = value.trim()
  if (text.length > 4096 || /\s/u.test(text)) return false
  if (UUID.test(text)) return false
  if (isIban(text) || (IBAN.test(text) && phrases.some((phrase) => ACCOUNT.test(phrase)))) return false
  return (
    (text.match(RUN) ?? []).some((run) => /[a-z]/iu.test(run) && /\d/u.test(run)) ||
    (text.match(MIXED_RUN) ?? []).some((run) => (run.match(TURN)?.length ?? 0) / run.length > TURNS)
  )
}

const BEARER_INSIDE = /\b(?:bearer|basic) +[\w+/=.-]{16,}/iu

/** A key in the middle of a description. An address in it is a link, and what stands in the marks of an editor is no text. */
export function hasKeyInside(text: string): boolean {
  if (!/\s/u.test(text.trim())) return false
  if (PEM.test(text) || PASSWORD_IN_ADDRESS.test(text) || BEARER_INSIDE.test(text)) return true
  return text
    .replaceAll(/<[^>]*>/gu, ' ')
    .split(/\s+/u)
    .some((word) => !/:\/\/|^(?:www\.|data:)/u.test(word) && isSecretValue(word))
}
