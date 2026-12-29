<script setup lang="ts">
/* Popovers that are higher than a low window. `?shape`: what is inside. */
const shape = String(useRoute().query.shape)
const people = Array.from({ length: 30 }, (_, index) => `Человек ${String(index + 1)}`)
const groups = [{ id: 'people', items: people.map((label) => ({ label })) }]
</script>

<template>
  <div class="flex justify-center pt-4">
    <UPopover
      open
      arrow
    >
      <UButton label="Открыть" />
      <template #content>
        <div
          v-if="shape === 'month'"
          class="flex flex-col gap-2 p-2"
        >
          <UCalendar />
          <UButton label="Весь месяц" />
        </div>
        <div
          v-else-if="shape === 'list'"
          class="max-h-96 w-60 overflow-y-auto"
          data-testid="list"
        >
          <p
            v-for="person in people"
            :key="person"
          >
            {{ person }}
          </p>
        </div>
        <div
          v-else-if="shape === 'column'"
          class="flex max-h-96 w-60 flex-col"
        >
          <p>Заголовок</p>
          <div
            class="overflow-y-auto"
            data-testid="list"
          >
            <p
              v-for="person in people"
              :key="person"
            >
              {{ person }}
            </p>
          </div>
        </div>
        <UCommandPalette
          v-else-if="shape === 'palette'"
          class="h-80 w-72"
          :groups="groups"
        />
        <div
          v-else
          class="flex min-h-64 w-60 flex-col"
          data-testid="column"
        >
          <div class="overflow-y-auto">одна строка</div>
        </div>
      </template>
    </UPopover>
  </div>
</template>
