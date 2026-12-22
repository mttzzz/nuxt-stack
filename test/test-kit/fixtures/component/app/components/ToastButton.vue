<script setup lang="ts">
const message = useToast().add()
const { title } = useRuntimeConfig().public
</script>
<template>
  <button>{{ message }} {{ title }} {{ useHeading('шапка') }}</button>
</template>
