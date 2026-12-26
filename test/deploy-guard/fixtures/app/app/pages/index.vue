<script setup lang="ts">
/* Navigation is programmatic: NuxtLink preloads the chunk, but the scenarios need a route whose chunk has not been loaded yet. */
const router = useRouter()
const details = ref(false)
const link = ref(false)
</script>

<template>
  <div data-testid="home">
    <button
      v-for="path in ['/about', '/styled', '/boom']"
      :key="path"
      @click="router.push(path)"
    >
      {{ path }}
    </button>
    <button @click="details = !details">details</button>
    <LazyDetails v-if="details" />
    <button @click="link = true">show link</button>
    <NuxtLink
      v-if="link"
      to="/about"
      prefetch-on="visibility"
    >
      about link
    </NuxtLink>
    <!-- Menu: page code is fetched when a link is hovered. -->
    <nav>
      <NuxtLink
        v-for="name in ['about', 'styled', 'settings']"
        :key="name"
        :to="`/${name}`"
      >
        menu {{ name }}
      </NuxtLink>
    </nav>
    <input data-testid="draft" />
    <img
      data-testid="logo"
      src="/logo.svg"
      alt=""
    />
  </div>
</template>
