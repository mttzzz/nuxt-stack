/* Как у настоящего: рантайм Nuxt здесь не загрузить. */
import { useNuxtApp } from '#app'

export * from 'pinia'
export const usePinia = () => useNuxtApp().$pinia
