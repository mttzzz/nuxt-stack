<script setup lang="ts">
const isByCode = 'otp' in useRoute().query
</script>

<template>
  <OtpSignIn v-if="isByCode" />
  <PasswordSignIn v-else />
</template>
