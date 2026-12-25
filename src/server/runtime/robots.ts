// oxlint-disable-next-line typescript/triple-slash-reference -- ручку маршрута проект типизирует сам, а объявления рядом с ней не видит
/// <reference path="./virtual.d.ts" />

import { defineHandler } from 'nitro'

import { policy } from '#nuxt-stack/search'

export default defineHandler((event) => {
  event.res.headers.set('content-type', 'text/plain; charset=utf-8')
  return policy.robots
})
