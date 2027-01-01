<script setup lang="ts">
/* A map of cards dragged by hand, as Vue Flow draws it: a pane moved by `transform`. `?by`: how the pane is known; `?bare`: no buttons beside it. */
const { query } = useRoute()
/* As `@xyflow/vue` 2 and `@vue-flow/core` 1 write them. */
const FLOW: Record<string, string> = {
  flow: 'vue-flow__viewport xyflow__viewport vue-flow__container',
  former: 'vue-flow__transformationpane vue-flow__container',
}
const at = ref({ x: 0, y: 0 })
Object.assign(window, { drag: (x: number, y: number) => (at.value = { x, y }) })
</script>

<template>
  <main class="relative h-dvh overflow-hidden">
    <div
      :class="FLOW[String(query.by)]"
      :data-pannable="query.by === 'mark' ? '' : undefined"
      :style="{ transform: `translate(${at.x}px, ${at.y}px)` }"
      class="grid w-[2000px] grid-cols-8 gap-x-10 gap-y-24"
    >
      <button
        v-for="card in 160"
        :key="card"
        type="button"
        class="bg-elevated h-16 rounded-md"
      >
        Шаг {{ card }}
      </button>
    </div>
    <div
      v-if="!('bare' in query)"
      class="absolute right-4 bottom-4 flex flex-col"
    >
      <UButton label="Ближе" />
      <UButton label="Дальше" />
    </div>
  </main>
</template>
