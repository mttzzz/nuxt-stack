<script setup lang="ts">
/* `?redirect=mounted`: a portal whose home page sends on as it is drawn, `?redirect=kept` with the query; `?redirect=late`: once it has read
   something. */
const { query } = useRoute()
const { redirect } = query
onMounted(() => {
  if (redirect === 'mounted') void navigateTo('/transactions')
  if (redirect === 'kept') void navigateTo({ path: '/transactions', query })
  if (redirect === 'late') setTimeout(() => void navigateTo('/transactions'), 1500)
})
</script>

<template>
  <FixturePage />
</template>
