<script setup lang="ts">
/* Переходы программные: NuxtLink подгружает чанк заранее, а сценариям нужен маршрут, чей чанк ещё не грузили. */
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
    <!-- Меню портала: код страниц едет, когда на ссылку навели. -->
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
  </div>
</template>
