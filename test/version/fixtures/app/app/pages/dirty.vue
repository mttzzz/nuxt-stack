<script setup lang="ts">
definePageMeta({ layout: 'form' })
const router = useRouter()
const value = ref('')
const warn = (event: BeforeUnloadEvent) => {
  if (value.value) event.preventDefault()
}
onMounted(() => addEventListener('beforeunload', warn))
onBeforeUnmount(() => removeEventListener('beforeunload', warn))
onBeforeRouteLeave(() => !value.value || confirm('Уйти без сохранения?'))
</script>

<template>
  <div data-testid="dirty">
    <input
      v-model="value"
      data-testid="value"
    />
    <button @click="router.push('/about')">leave</button>
  </div>
</template>
