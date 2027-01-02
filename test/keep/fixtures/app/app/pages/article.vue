<script setup lang="ts">
/* A form whose title stands in a window teleported out of it, one text in an editor and another one that is edited in a window of its own. */
const state = reactive({ title: '', text: '', prompt: 'Старое', color: 'red', access: 'staff', about: '' })
const isOpen = ref(false)
const isLarge = ref(false)
const isBeside = ref(false)
Object.assign(window, { stateOf: () => JSON.parse(JSON.stringify(state)) })
</script>

<template>
  <div class="h-96 overflow-y-auto border">
    <UForm
      :state="state"
      @submit="() => {}"
    >
      <div class="space-y-4 p-6">
        <UButton
          label="Настройки статьи"
          aria-haspopup="dialog"
          @click="isOpen = true"
        />
        <UModal
          v-model:open="isOpen"
          title="Настройки статьи"
        >
          <template #body>
            <UFormField label="Заголовок"><UInput v-model="state.title" /></UFormField>
          </template>
          <template #footer="{ close }"
            ><UButton
              label="Готово"
              @click="close"
          /></template>
        </UModal>
        <div data-testid="editor">
          <UEditor
            v-model="state.text"
            content-type="html"
            class="min-h-20"
          />
        </div>
        <UTextarea
          :model-value="state.prompt"
          aria-label="Промпт"
          readonly
          @click="isLarge = true"
        />
        <UModal
          v-model:open="isLarge"
          title="Промпт целиком"
        >
          <template #body
            ><UTextarea
              v-model="state.prompt"
              aria-label="Весь промпт"
          /></template>
        </UModal>
        <UFormField
          label="Цвет"
          name="color"
          ><USelect
            v-model="state.color"
            :items="[
              { label: 'Красный', value: 'red' },
              { label: 'Синий', value: 'blue' },
            ]"
        /></UFormField>
        <URadioGroup
          v-model="state.access"
          name="access"
          :items="[
            { label: 'Сотрудникам', value: 'staff' },
            { label: 'Всем', value: 'everyone' },
          ]"
        />
        <UFormField
          label="О чём"
          name="about"
          ><UTextarea v-model="state.about"
        /></UFormField>
      </div>
    </UForm>
  </div>
  <UButton
    label="Рядом"
    @click="isBeside = true"
  />
  <UModal
    v-model:open="isBeside"
    title="Рядом"
  >
    <template #body
      ><UInput
        v-model="state.title"
        aria-label="Не из формы"
    /></template>
  </UModal>
</template>
