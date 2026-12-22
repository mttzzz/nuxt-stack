<script setup lang="ts">
/* Своя страница ошибки, как у проектов: сама она в entry, а ленивый компонент догружает после монтирования — через минуту, чтобы не
   мешать другим сценариям. */
const details = ref(false)
onMounted(() => {
  setTimeout(() => {
    details.value = true
  }, 60_000)
})
</script>

<template>
  <LazyDetails v-if="details" />
</template>
