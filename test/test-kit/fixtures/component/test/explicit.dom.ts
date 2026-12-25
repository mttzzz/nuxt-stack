/* Explicit import from `#components`: own components are real, library ones behave as not wired up. */
import { expect, mock, test } from 'bun:test'

import { defineComponent, h } from 'vue'

import { ChildCard, UIcon } from '#components'

import OwnChildCard from '../app/components/ChildCard.vue'
import ExplicitImports from '../app/components/ExplicitImports.vue'
import { iconLabel, projectCard } from '../app/composables/useIconLabel'
import { mount } from './render'

const Fake = defineComponent({ props: ['name'], setup: (props) => () => h('s', `подмена ${String(props.name)}`) })

test('в .vue: свой компонент настоящий, библиотечный — элементом с атрибутами', () => {
  expect(mount(ExplicitImports)).toBe('<div><uicon name="звезда"></uicon><article>«явный»</article></div>')
})

test('зарегистрированный тестом библиотечный компонент берётся он', () => {
  expect(mount(ExplicitImports, (app) => app.component('UIcon', Fake))).toContain('<s>подмена звезда</s>')
})

test('в .ts под app и в файле теста — те же компоненты', () => {
  expect(projectCard).toBe(OwnChildCard)
  expect(ChildCard).toBe(OwnChildCard)
  expect(mount({ render: () => [iconLabel('лупа'), h(UIcon, { name: 'дом' })] })).toBe(
    '<uicon name="лупа"></uicon><uicon name="дом"></uicon>',
  )
})

/* Last: the module mock lasts until the end of the file. */
test('mock.module(#components) теста по-прежнему действует', () => {
  void mock.module('#components', () => ({ UIcon: 'i' }))
  expect(mount({ render: () => iconLabel('лупа') })).toBe('<i name="лупа"></i>')
})
