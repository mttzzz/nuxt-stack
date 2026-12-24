import { expect, test } from 'bun:test'

import type { Nuxt } from 'nuxt/schema'

import { addTheme } from '../../src/defaults/ui-theme.ts'

test('своё значение главнее заводского, а сочетания вариантов складываются: своё — последним', () => {
  const appConfig = {
    theme: 'своя',
    ui: {
      modal: {
        slots: { content: 'своё' },
        compoundVariants: [{ fullscreen: false, class: { content: 'своё сочетание' } }],
      },
    },
  }
  const nuxt = { options: { appConfig }, hook: () => {} } as unknown as Nuxt
  addTheme({ modal: { slots: { content: 'заводское', body: 'тело' }, compoundVariants: [{ class: 'общее' }] } }, nuxt)
  addTheme({ tooltip: { slots: { text: 'подсказка' } } }, nuxt)
  expect(nuxt.options.appConfig as unknown).toEqual({
    theme: 'своя',
    ui: {
      modal: {
        slots: { content: 'своё', body: 'тело' },
        compoundVariants: [{ class: 'общее' }, { fullscreen: false, class: { content: 'своё сочетание' } }],
      },
      tooltip: { slots: { text: 'подсказка' } },
    },
  })
})
