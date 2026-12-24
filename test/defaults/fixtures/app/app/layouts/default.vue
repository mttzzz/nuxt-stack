<script setup lang="ts">
import { brand } from '../parts/brand'
import { menu } from '../parts/menu'

const count = useRoute().path.length
</script>

<template>
  <div>
    {{ brand(count) }} {{ menu(count) }}
    <slot />
  </div>
</template>
