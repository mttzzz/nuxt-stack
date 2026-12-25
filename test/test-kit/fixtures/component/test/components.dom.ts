import { expect, test } from 'bun:test'

import { defineComponent, h } from 'vue'

import ParentList from '../app/components/ParentList.vue'
import { render } from './render'

test('компоненты проекта подключаются по именам Nuxt', () => {
  expect(render(ParentList)).toBe('«первая»«вторая»«третья»значок')
})

/* The Lazy variant is a separate component, as in Nuxt: it is substituted by its own name. */
test('зарегистрированный тестом компонент главнее', () => {
  const Fake = defineComponent({ props: ['title'], setup: (props) => () => h('s', `подмена ${String(props.title)}`) })
  expect(render(ParentList, {}, (app) => app.component('ChildCard', Fake))).toBe(
    'подмена перваяподмена вторая«третья»значок',
  )
})
