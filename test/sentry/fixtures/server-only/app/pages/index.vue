<script setup lang="ts">
if (useRoute().query.broken !== undefined) throw new RangeError('страница не нарисована')
</script>

<template>
  <h1>Витрина</h1>
</template>
