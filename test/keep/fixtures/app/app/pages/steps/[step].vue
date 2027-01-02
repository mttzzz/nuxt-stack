<script setup lang="ts">
/* Steps of one form, each with its address. */
definePageMeta({ key: 'steps' })
const { params } = useRoute()
const state = reactive({ title: '', first: '', about: '' })
void params
</script>

<template>
  <main class="p-4">
    <UForm
      :state="state"
      @submit="() => {}"
    >
      <template v-if="$route.params.step === '1'">
        <UInput
          v-model="state.title"
          aria-label="Название"
        />
        <UInput
          v-model="state.first"
          type="password"
          aria-label="Вход"
        />
      </template>
      <UInput
        v-else
        v-model="state.about"
        aria-label="Описание"
      />
    </UForm>
  </main>
</template>
