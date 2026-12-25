<script setup lang="ts">
import { formatByn } from '@mttzzz/nuxt-stack/money'

const LONG =
  'Сумма считается по оплаченным счетам за выбранный период, без возвратов и без счетов, которые менеджер отметил как ошибочные. Пересчёт раз в час.'
const amount = ref<number | undefined>(1500)
const native = ref(1500)
const russian = ref<number | undefined>()
const english = ref<number | undefined>()
const bounded = ref(5)
const plain = ref('текст')
const TAIL = 'Республиканское унитарное предприятие почтовой связи, отделение в городе с длинным названием'
const PLACES = Array.from({ length: 3 }, (_, index) => ({ label: `${TAIL.repeat(9)} № ${index}`, value: index }))
const place = ref()
const short = ref()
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
      <output data-testid="wheel">{{ amount }} {{ native }}</output>

      <UInputNumber
        v-model="russian"
        locale="ru"
        :step="0.01"
        aria-label="по-русски"
      />
      <UInputNumber
        v-model="english"
        locale="en"
        :step="0.01"
        aria-label="по-английски"
      />
      <UInputNumber
        v-model="bounded"
        :min="1"
        :max="1000"
        aria-label="пределы"
      />
      <span class="byn">{{ formatByn('1500.5') }}</span>
      <b class="byn text-3xl font-bold tracking-tight">{{ formatByn(2500.5) }}</b>
      <span>{{ formatByn(3500.5) }}</span>
      <span class="byn font-mono">{{ formatByn(4500.5) }}</span>
      <USelect
        v-model="place"
        :items="PLACES"
        class="w-40"
        aria-label="длинный список"
      />
      <USelectMenu
        v-model="place"
        :items="PLACES"
        class="w-40"
        aria-label="длинный с поиском"
      />
      <USelectMenu
        v-model="place"
        :items="PLACES"
        virtualize
        aria-label="окно строк с поиском"
        class="w-48"
      />
      <UInputMenu
        v-model="place"
        :items="PLACES"
        virtualize
        open-on-click
        aria-label="окно строк с вводом"
        class="w-48"
      />
      <USelect
        v-model="short"
        :items="['Да', 'Нет']"
        class="w-40"
        aria-label="короткий список"
      />
      <div
        v-for="strip in ['', '[scrollbar-width:none]']"
        :key="strip"
        class="size-20 overflow-auto"
        :class="strip"
        data-testid="scroll"
      >
        <p class="h-96">прокрутка</p>
      </div>
      <UStepper
        :items="[{ title: 'Первый' }, { title: 'Второй' }]"
        class="w-96"
      />
      <output data-testid="decimal">{{ russian ?? 'пусто' }} {{ english ?? 'пусто' }}</output>
    </div>
  </div>
</template>
