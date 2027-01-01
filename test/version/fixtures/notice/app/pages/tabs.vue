<script setup lang="ts">
/* A page that scrolls itself, with a bar of tabs at the bottom of a phone. `?rows`: how many; with few it fits. */
const rows = Number(useRoute().query.rows ?? 30)
const TABS = [
  ['Сегодня', 'i-lucide-sun'],
  ['Смены', 'i-lucide-calendar'],
  ['Люди', 'i-lucide-users'],
  ['Ещё', 'i-lucide-menu'],
] as const
</script>

<template>
  <main class="pb-16">
    <ul class="divide-default divide-y">
      <li
        v-for="line in rows"
        :key="line"
        class="flex h-14 items-center justify-between px-4"
      >
        Смена {{ line }}
        <UButton
          size="sm"
          variant="soft"
          :label="`Открыть ${line}`"
        />
      </li>
    </ul>
    <nav
      data-testid="bar"
      class="bg-default border-default fixed inset-x-0 bottom-0 flex h-16 border-t lg:hidden"
    >
      <a
        v-for="[label, icon] in TABS"
        :key="label"
        href="#"
        class="text-muted flex flex-1 flex-col items-center justify-center gap-1 text-xs"
      >
        <UIcon
          :name="icon"
          class="size-5"
        />
        {{ label }}
      </a>
    </nav>
  </main>
</template>
