<script setup lang="ts">
import { can } from '@mttzzz/nuxt-stack/access/client'

import { signOut, useSession } from '~/utils/auth-client'
import { viewReports } from '~~/shared/utils/abilities/reports'

const session = useSession()
const answer = ref('')

/* Тест включает метками: главная, которая сама уводит дальше (из setup или после отрисовки), и главная, которая падает. */
if (localStorage.getItem('homeCrash')) {
  localStorage.removeItem('homeCrash')
  throw createError({ statusCode: 500, message: 'главная упала', fatal: true })
}
if (localStorage.getItem('homeSetup')) await navigateTo('/reports')
/* Данные страницы: пока они идут, её не показывают. */
if (localStorage.getItem('homeData')) await $fetch('/api/journal', { retry: 0 })
onMounted(() => {
  if (localStorage.getItem('homeRedirect')) void navigateTo('/reports')
})

async function load() {
  answer.value = 'жду'
  answer.value = await $fetch('/api/reports', { retry: 0 }).then(
    ({ viewer }) => `отчёты для ${viewer}`,
    (error) => `отказ ${error.status}`,
  )
}
/* Отказ не ловит никто: его увидит обработчик ошибок Vue. */
async function loadUnguarded() {
  await $fetch('/api/scripted', { retry: 0 })
}
async function leave() {
  await signOut()
  await navigateTo('/auth/signin')
}
</script>

<template>
  <main>
    <h1>Главная</h1>
    <p>Вошёл: {{ session.data?.user.name }}</p>
    <Can :ability="viewReports"><p>отчёты видны</p></Can>
    <Cannot :ability="viewReports"><p>отчётов не видно</p></Cannot>
    <p v-if="can('editReports')">правка видна</p>
    <button @click="load">загрузить</button>
    <button @click="loadUnguarded">загрузить без catch</button>
    <button @click="leave">выйти</button>
    <output>{{ answer }}</output>
    <nav>
      <NuxtLink to="/reports">отчёты</NuxtLink>
      <NuxtLink to="/partners/p1">свой партнёр</NuxtLink>
      <NuxtLink to="/partners/p2">чужой партнёр</NuxtLink>
      <NuxtLink to="/typo">опечатка</NuxtLink>
      <NuxtLink to="/nowhere">никуда</NuxtLink>
    </nav>
  </main>
</template>
