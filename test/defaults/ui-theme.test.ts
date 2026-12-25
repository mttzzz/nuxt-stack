import { expect, test } from 'bun:test'

import type { Nuxt } from 'nuxt/schema'

import { addTheme } from '../../src/defaults/ui-theme.ts'

test('классы и сочетания вариантов складываются: своё — последним, поэтому в споре главнее', () => {
  const appConfig = {
    theme: 'своя',
    menu: ['свой'],
    ui: {
      modal: {
        slots: { content: 'своё', footer: ['свой', 'список'] },
        compoundVariants: [{ fullscreen: false, class: { content: 'своё сочетание' } }],
      },
    },
  }
  const nuxt = { options: { appConfig }, hook: () => {} } as unknown as Nuxt
  addTheme(
    { modal: { slots: { content: 'заводское', body: 'тело', footer: 'низ' }, compoundVariants: [{ class: 'общее' }] } },
    nuxt,
  )
  addTheme({ tooltip: { slots: { text: 'подсказка' } } }, nuxt)
  expect(nuxt.options.appConfig as unknown).toEqual({
    theme: 'своя',
    menu: ['свой'],
    ui: {
      modal: {
        slots: { content: 'заводское своё', body: 'тело', footer: ['низ', 'свой', 'список'] },
        compoundVariants: [{ class: 'общее' }, { fullscreen: false, class: { content: 'своё сочетание' } }],
      },
      tooltip: { slots: { text: 'подсказка' } },
    },
  })
})
