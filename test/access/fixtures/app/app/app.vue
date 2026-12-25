<script setup lang="ts">
import { useSession } from '~/utils/auth-client'

/* This is what apps with workspaces do: the page is mounted anew when the owner of what it shows changes, and
   so is the sign-in page in the middle of a navigation away from it. The test turns this on with a flag, and
   `remount()` mounts anew at a moment of its choosing. */
const session = import.meta.client && localStorage.getItem('keyedPage') ? useSession() : undefined
const remounts = useState('remounts', () => 0)
</script>

<template>
  <NuxtPage :key="session || remounts ? `${remounts}:${session?.data?.user.id ?? ''}` : undefined" />
</template>
