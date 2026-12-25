/* Вход того, что выполняется на странице: файл собирается на лету (`../page.ts`) и живёт в её глобальной переменной. */

import { steady } from '../keys.ts'
import * as act from './act.ts'
import type { Finding, PageApi } from './api.ts'
import { axeFindings } from './axe.ts'
import { findingOn, isForeign, keepingScroll, sceneOf } from './boxes.ts'
import { CONTENT, LOADED, nuxtApp } from './content.ts'
import { captionTorn, LAYOUT, type Rule } from './layout.ts'
import * as planting from './plants.ts'

const RULES: Record<Parameters<PageApi['measure']>[0], Rule[]> = {
  layout: LAYOUT,
  widths: [captionTorn, ...LAYOUT],
  test: [...CONTENT, ...LAYOUT],
  open: [...CONTENT, ...LOADED, ...LAYOUT],
}

const api: PageApi = {
  ...act,
  ...planting,
  axe: axeFindings,

  measure(what) {
    const found: Finding[] = []
    keepingScroll(() => {
      const scene = sceneOf({ toasts: what !== 'test' })
      for (const rule of RULES[what]) {
        rule(scene, (name, element, details) => {
          if (!isForeign(element)) found.push(findingOn(name, element, details))
        })
      }
    })
    return found
  },

  finishAnimations() {
    for (const animation of document.getAnimations()) {
      const isEndless = animation.effect?.getComputedTiming().endTime === Infinity
      /* Привязанную к прокрутке двигает прокрутка, а не время. */
      if (!isEndless && animation.timeline === document.timeline && animation.playbackRate !== 0) animation.finish()
    }
  },

  route: () => nuxtApp()?.$router?.currentRoute.value.matched.at(-1)?.path ?? steady(location.pathname),
}

Object.assign(globalThis, { nuxtStackInspect: api })
