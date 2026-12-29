/* WHAT A PAGE SAYS when something fails, by the language it speaks: a portal with `@nuxtjs/i18n` in its present one, any other in Russian. */

import { type Ours, ourWords } from '../../words/ours.ts'
import type { InspectWindow } from './window.ts'

export interface PageWords {
  /** Words about a failure. */
  failure: RegExp
  /** Words about a list with nothing in it. */
  empty: RegExp
  /** Words about a new version. */
  version: string
}

export const WORDS: Readonly<Record<Ours, PageWords>> = {
  ru: {
    failure:
      /не удал|не обновля|не получ|ошибк|нет связи|нет сети|недоступ|не отвеча|повтор|попробуйте|обновите|сбой|не загруз|прервал|проверьте|что-то пошло|отказ|нельзя|некоррект|неверн/iu,
    empty: /не найден[оыа]?|нет данных|пока нет|ничего нет|ничего не найдено|список пуст/iu,
    version: 'верси|обнов',
  },
  en: {
    failure:
      /could ?n[o’']t|could not|can ?n[o’']t|can[’']t|did ?n[o’']t|did not|was ?n[o’']t|has not been|fail|error|no connection|offline|unavailable|not (?:available|responding|respond|allowed|valid)|try again|retry|reload|refresh|went wrong|was lost|interrupted|denied|permission|invalid|incorrect|wrong|please check/iu,
    empty:
      /not found|no (?:data|results|matches|items|records|\w+ yet)\b|nothing (?:here|found|yet|to show)|list is empty/iu,
    version: 'version|updat',
  },
  es: {
    failure:
      /no se pud|no se puede|no pudimos|no se (?:est[aá]n? )?(?:actualiz|carg|guard|envi|subi)|no carg|error|fall[oóa]|sin conexión|no hay conexión|no está disponible|no responde|no respondió|int[eé]nt|reintent|actualice|salió mal|se perdió|se interrumpió|deneg|no tiene (?:acceso|permiso)|no es válid|incorrect|revise/iu,
    empty:
      /no se encontr|no hay (?:datos|resultados|nada|registros|elementos)|sin (?:datos|resultados)|(?:todavía|aún) no hay|lista (?:está )?vacía/iu,
    version: 'versi[oó]n|actualiz',
  },
}

export async function wordsOf(window: InspectWindow): Promise<PageWords> {
  return WORDS[ourWords((await window.call('language')) ?? 'ru').words]
}
