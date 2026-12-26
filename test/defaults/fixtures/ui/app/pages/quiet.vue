<script setup lang="ts">
/* Links under a resting mouse. */
const address = ref('/target')
const clicks = ref(0)
</script>

<template>
  <main class="grid w-60 gap-4 p-10">
    <NuxtLink
      :to="address"
      data-testid="inside"
    >
      <span>внутри</span> <b data-testid="part">портала</b>
    </NuxtLink>
    <a
      href="https://example.com/there"
      data-testid="outside"
    >
      наружу
    </a>
    <a
      href="/target"
      role="menuitem"
      tabindex="-1"
      class="cursor-help"
      data-testid="own"
      @click.prevent="clicks += 1"
    >
      со своей ролью {{ clicks }}
    </a>
    <button @focus="address = '/links'">сменить адрес</button>
  </main>
</template>
