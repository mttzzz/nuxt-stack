/* Entry point of what runs on the page: the file is built on the fly (`../page.ts`) and is kept in its global variable. */

import { steady } from '../keys.ts'
import * as act from './act.ts'
import type { Finding, PageApi } from './api.ts'
import { axeFindings } from './axe.ts'
import { findingOn, isForeign, keepingScroll, sceneOf } from './boxes.ts'
import { CONTENT, language, LOADED, nuxtApp } from './content.ts'
import * as holding from './held.ts'
import * as icons from './icons.ts'
import { captionTorn, hintCut, LAYOUT, openedHintCut, type Rule } from './layout.ts'
import * as planting from './plants.ts'

const RULES: Record<Parameters<PageApi['measure']>[0], Rule[]> = {
  layout: [hintCut, ...LAYOUT],
  widths: [captionTorn, hintCut, ...LAYOUT],
  hints: [openedHintCut],
  test: [...CONTENT, ...LAYOUT],
  open: [...CONTENT, ...LOADED, hintCut, ...LAYOUT],
}

const api: PageApi = {
  ...act,
  ...holding,
  ...icons,
  ...planting,
  axe: axeFindings,

  language,

  measure(what, unmarked) {
    const found: Finding[] = []
    keepingScroll(() => {
      const scene = sceneOf({ toasts: what !== 'test', ...(unmarked && { unmarked }) })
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
      /* A scroll-linked animation is moved by scrolling, not by time. */
      if (!isEndless && animation.timeline === document.timeline && animation.playbackRate !== 0) animation.finish()
    }
  },

  route: () => nuxtApp()?.$router?.currentRoute.value.matched.at(-1)?.path ?? steady(location.pathname),
}

Object.assign(globalThis, { nuxtStackInspect: api })
