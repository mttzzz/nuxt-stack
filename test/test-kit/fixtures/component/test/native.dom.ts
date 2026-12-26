import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import ParentList from '../app/components/ParentList.vue'
import { mount } from './render'

test('no native addon in the process', () => {
  expect(mount(ParentList).innerHTML).not.toBe('')
  const files = readFileSync('/proc/self/maps', 'utf8').match(/\S+\.node$/gmu) ?? []
  expect([...new Set(files)]).toEqual([])
})
