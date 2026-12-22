<script setup lang="ts">
import './box.css'
import type { CardProps } from '../../../shared/types/card'

defineProps<CardProps>()
</script>
<template>
  <p class="box">{{ title }} {{ compact ? 'кратко' : 'полно' }}</p>
</template>
