<script setup lang="ts">
import SearchField from '@mttzzz/nuxt-stack/search-field'

/* Every place of `SearchField` a test looks at; the words of the address say which one. */
const { query } = useRoute()
const hint = String(query.hint ?? 'Номер заказа, клиент или телефон')
const size = (query.size ?? 'md') as 'md'
const text = ref(String(query.text ?? ''))
const lazy = ref('')
const isLoading = ref(false)
const isOpen = ref(false)
const inside = ref('')
const own = useTemplateRef('own')
const pressed = ref('')
</script>

<template>
  <main class="flex flex-col gap-4 p-4">
    <!-- A row with more than it has room for. -->
    <div
      v-if="'row' in query"
      class="flex min-w-0 items-center gap-2"
      data-testid="row"
    >
      <!-- As the docs had it before. -->
      <UInput
        v-if="'old' in query"
        v-model="text"
        icon="i-lucide-search"
        :placeholder="hint"
        :size="size"
        class="w-96"
      >
        <template #trailing>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="link"
            size="xs"
            aria-label="Очистить поиск"
            :class="{ invisible: !text }"
            @click="text = ''"
          />
        </template>
      </UInput>
      <SearchField
        v-else
        v-model="text"
        :placeholder="hint"
        :size="size"
        :class="{ 'w-96': !('auto' in query) }"
        :ui="'high' in query ? { base: 'min-h-14' } : {}"
      />
      <UButton
        label="Сегодня, 1 января"
        color="neutral"
        variant="outline"
        class="w-48 min-w-28 justify-center"
      />
      <UButton
        v-if="!('short' in query)"
        label="Создать"
        class="shrink-0"
      />
    </div>
    <template v-else>
      <div
        class="flex items-center gap-2"
        data-testid="wide"
      >
        <SearchField
          ref="own"
          v-model="text"
          :placeholder="hint"
          :size="size"
          :slash="!('no-slash' in query)"
          :disabled="'disabled' in query"
          class="w-96"
          @keydown.enter="pressed = own?.inputRef?.value ?? ''"
        />
        <output data-testid="text">{{ text }}</output>
        <output data-testid="pressed">{{ pressed }}</output>
      </div>
      <div
        class="flex w-60"
        data-testid="narrow"
      >
        <SearchField
          placeholder="Номер заказа, клиент или телефон"
          :slash="false"
          :ui="{ base: 'ps-12' }"
        />
      </div>
      <div class="flex items-center gap-2">
        <SearchField
          v-model.lazy="lazy"
          :loading="isLoading"
          :slash="false"
          data-testid="lazy"
        />
        <output data-testid="sent">{{ lazy }}</output>
        <UButton
          label="Читать"
          @click="isLoading = !isLoading"
        />
        <UButton
          label="Извне"
          @click="lazy = 'извне'"
        />
      </div>
      <textarea
        aria-label="Заметка"
        class="ring"
      />
      <UModal
        v-model:open="isOpen"
        title="Выбор клиента"
      >
        <UButton
          label="Выбрать"
          class="self-start"
        />
        <template #body>
          <SearchField
            v-model="inside"
            placeholder="Имя клиента"
            autofocus
            class="w-full"
          />
        </template>
      </UModal>
    </template>
  </main>
</template>
