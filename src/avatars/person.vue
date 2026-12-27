<script lang="ts">
import { h } from 'vue'

/* The `<img>` of the picture. `loading` comes before `src`: WebKit starts the load the moment the address is set and takes no notice of
   «lazy» given after it, and `UAvatar` gives the address first. A picture that is not square keeps the head: it is cut nearer the top. A thin
   line inside the edge keeps a drawing on white apart from a white page. Under a transparent picture that has come is white, in both
   themes. */
const LazyImage = Object.assign(
  ({ src, class: themed, ...rest }: Record<string, unknown>) =>
    h('img', {
      loading: 'lazy',
      decoding: 'async',
      ...rest,
      class: [
        themed,
        'object-[50%_35%] outline-1 -outline-offset-1 outline-black/10 data-loaded:bg-white dark:outline-white/10',
      ],
      src,
    }),
  { inheritAttrs: false },
)
</script>

<script setup lang="ts">
/* A PERSON'S PICTURE over `UAvatar`: the copy that fits the circle, and without a picture, or when it does not load, the initials on the
   person's colour. It stands in first screens and in lists: it brings nothing heavy with it. */

import { computed, shallowRef, watch } from 'vue'

import { UAvatar } from '#components'

import { PersonIcon } from '../icons.ts'
import { initialsOf, tintOf } from './names.ts'
import { avatarAt, SMALL } from './types.ts'

const {
  name,
  image = undefined,
  size = undefined,
  alt = undefined,
} = defineProps<{
  name: string
  image?: string | null | undefined
  /** A size of Nuxt UI, or a side in px. */
  size?: '3xs' | '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | number | undefined
  /** What a screen reader says for a picture that stands alone. Without it the picture is silent: the name stands beside it. */
  alt?: string | undefined
}>()

/* Nuxt UI's own sizes end at 48 px, which the small copy covers. */
const src = computed(() => avatarAt(image, typeof size === 'number' ? size : SMALL / 2))
const isFailed = shallowRef(false)
/* The white ground comes with the picture: before it the circle is the theme's quiet one. */
const isLoaded = shallowRef(false)
watch(src, () => {
  isFailed.value = false
  isLoaded.value = false
})
const initials = computed(() => initialsOf(name))

/* While a picture is on its way the ground is the theme's quiet one: the colour comes only with the initials. */
const style = computed(() => ({
  ...(typeof size === 'number' && {
    width: `${size}px`,
    height: `${size}px`,
    fontSize: `${Math.round(size * 0.4)}px`,
  }),
  ...((!src.value || isFailed.value) && { backgroundColor: tintOf(name) }),
}))
</script>

<template>
  <!-- `contain-layout`: the circle has no baseline of its own. With initials it would be that of the letters and with a picture its bottom
       edge, and lines of a list would stand at different heights. -->
  <!-- A project's styles take classes from `.vue` files only: `avatarProps` of `./names.ts` needs the plain `text-white`. -->
  <!-- An image of its own: with `@nuxt/image` in the project the address would go through its optimizer, which has no session. -->
  <UAvatar
    :src="src"
    :alt="alt ?? ''"
    :text="initials"
    :icon="initials ? undefined : PersonIcon"
    :size="typeof size === 'number' ? undefined : size"
    :as="{ img: LazyImage }"
    :style="style"
    :role="alt ? 'img' : undefined"
    :aria-label="alt"
    :aria-hidden="alt ? undefined : 'true'"
    :data-loaded="isLoaded || undefined"
    class="contain-layout **:data-[slot=fallback]:text-white **:data-[slot=icon]:text-white"
    @load="isLoaded = true"
    @error="isFailed = true"
  />
</template>
