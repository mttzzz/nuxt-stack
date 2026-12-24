<script setup lang="ts">
const LONG =
  'Сумма считается по оплаченным счетам за выбранный период, без возвратов и без счетов, которые менеджер отметил как ошибочные. Пересчёт раз в час.'
const amount = ref<number | undefined>(1500)
const native = ref(1500)
const plain = ref('текст')
</script>

<template>
  <div class="h-[3000px] p-8">
    <div class="flex flex-col items-start gap-4">
      <UTooltip text="Скачать"><UButton label="короткая" /></UTooltip>
      <UTooltip :text="LONG"><UButton label="длинная" /></UTooltip>
      <UTooltip :text="'Первая строка\nВторая строка'"><UButton label="две строки" /></UTooltip>
      <UTooltip :text="'x'.repeat(200)"><UButton label="без пробелов" /></UTooltip>
      <UTooltip
        text="Своя ширина у места"
        :ui="{ content: 'max-w-24' }"
      >
        <UButton label="своя" />
      </UTooltip>

      <UInputNumber
        v-model="amount"
        aria-label="сумма"
      />
      <UInput
        v-model="native"
        type="number"
        aria-label="родное"
      />
      <UInput
        v-model="plain"
        aria-label="обычное"
      />
      <output>{{ amount }} {{ native }}</output>
    </div>
  </div>
</template>
