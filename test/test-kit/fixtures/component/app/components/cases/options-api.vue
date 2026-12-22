<script lang="ts">
export default defineComponent({
  props: { readonly: Boolean, label: { type: String, default: 'поле' } },
})
</script>
<template>
  <p>{{ readonly ? 'только чтение' : 'правится' }} {{ formatTitle(label) }}</p>
</template>
