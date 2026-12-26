<script setup lang="ts">
/* THE TEXT OF A NEWS ENTRY, rendered on the server from the project's own files in git. A link into the portal goes through the router; any
   other address, the portal's `/api/` files included, opens a new tab and leaves this one where it is. */

import { navigateTo } from 'nuxt/app'
import { onMounted, onUpdated, useTemplateRef } from 'vue'

const { html } = defineProps<{ html: string }>()
const emit = defineEmits<{ navigate: [] }>()

const root = useTemplateRef<HTMLElement>('root')

/* The path inside the app, or `undefined` for an address that is not a page of the portal. */
function inside(link: HTMLAnchorElement): string | undefined {
  const url = new URL(link.href, location.href)
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return undefined
  return `${url.pathname}${url.search}${url.hash}`
}

function mark(): void {
  for (const link of root.value?.querySelectorAll('a[href]') ?? []) {
    if (!(link instanceof HTMLAnchorElement) || link.protocol === 'mailto:' || link.protocol === 'tel:') continue
    if (inside(link) !== undefined) continue
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
}
onMounted(mark)
onUpdated(mark)

function follow(event: MouseEvent): void {
  /* A click with a modifier or the middle button asks the browser for a tab of its own. */
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!(link instanceof HTMLAnchorElement) || link.target === '_blank') return
  const path = inside(link)
  if (path === undefined) return
  event.preventDefault()
  emit('navigate')
  void navigateTo(path)
}
</script>

<template>
  <div
    ref="root"
    class="text-default [&_a]:text-primary [&_blockquote]:border-accented [&_blockquote]:text-muted [&_code]:bg-elevated wrap-anywhere text-sm/6 [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_code]:rounded-sm [&_code]:px-1 [&_code]:font-mono [&_h1]:mt-4 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-lg [&_li]:my-1 [&_ol]:list-decimal [&_ol]:ps-5 [&_p]:my-2 [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto [&_td]:border-default [&_td]:border [&_td]:px-2 [&_th]:border-default [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:ps-5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
    @click="follow"
    v-html="html"
  />
</template>
