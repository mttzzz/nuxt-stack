<script setup lang="ts">
/* THE MENU OF A SIDEBAR: a vertical `UNavigationMenu` that works collapsed too. Nuxt UI lists one level beside the icon of a group, forgets
   `defaultOpen` in a menu that started collapsed, does not mark the group of the open page and drops badges with the words. The rest is
   Nuxt UI's: props, listeners and slots pass through, and the project's own `#item-content` is used instead of the list made here. */

import type { NavigationMenuItem } from '@nuxt/ui'
import { useRoute, useRouter } from 'nuxt/app'
import { computed, useAttrs, useSlots } from 'vue'

import { UNavigationMenu } from '#components'

defineOptions({ inheritAttrs: false })
const { items = [], collapsed = false } = defineProps<{
  items?: NavigationMenuItem[] | NavigationMenuItem[][]
  collapsed?: boolean
}>()

const route = useRoute()
const router = useRouter()
const slots = useSlots()
const attrs = useAttrs()
const labelKey = String(attrs['labelKey'] ?? attrs['label-key'] ?? 'label')

/* Whether the open page is at this address or under it. */
function isAt({ to, exact }: NavigationMenuItem): boolean {
  if (!to || (typeof to === 'string' && !to.startsWith('/'))) return false
  const { path } = router.resolve(to)
  return route.path === path || (!exact && route.path.startsWith(`${path}/`))
}
/* The project's own `active` is the answer where it gave one. */
const holdsPage = (item: NavigationMenuItem): boolean => item.active ?? (item.children?.some(holdsPage) || isAt(item))
/* A number, `9+` included: something waits there. A word («бета») says what the entry is. */
const hasCount = ({ badge, children }: NavigationMenuItem): boolean =>
  /[1-9]/u.test(String((typeof badge === 'object' ? badge.label : badge) ?? '')) || !!children?.some(hasCount)

/* An icon has no room for a number: a dot says there is one, and a screen reader still hears it. */
const asIcon = (item: NavigationMenuItem): NavigationMenuItem => ({
  ...item,
  active: item.children?.length ? holdsPage(item) : item.active,
  chip: item.chip ?? hasCount(item),
  ...(item.badge ? { ui: { ...item.ui, linkTrailing: 'block sr-only' } } : {}),
})
const icons = computed(() => items.map((entry) => (Array.isArray(entry) ? entry.map(asIcon) : asIcon(entry))))

/* Every level of a group in one list, in the order of the items: a group inside it is a section under its name, a deeper one under its
   path. A page chosen closes the list. */
function sectionsOf(group: NavigationMenuItem, close?: () => void): NavigationMenuItem[][] {
  const sections: { path: string[]; pages: NavigationMenuItem[] }[] = [{ path: [], pages: [] }]
  const add = (entries: NavigationMenuItem[], path: string[]): void => {
    for (const item of entries) {
      if (item.children?.length) {
        /* A group with a page of its own heads its section with the link to it. */
        const own = item.to && item.type !== 'trigger' ? [{ ...item, children: undefined }] : []
        add([...own, ...item.children], [...path, String(item[labelKey])])
        continue
      }
      let section = sections.at(-1)!
      if (section.path !== path) sections.push((section = { path, pages: [] }))
      section.pages.push({
        ...item,
        onSelect: (event: Event) => {
          item.onSelect?.(event)
          close?.()
        },
      })
    }
  }
  add(group.children ?? [], sections[0]!.path)
  const [first = [], ...rest] = sections.map(({ path, pages }) => [
    { type: 'label' as const, [labelKey]: path.join(' › ') || group[labelKey] },
    ...pages,
  ])
  /* Of nothing but groups: its name stands over the first of them, without a line between. */
  return first.length > 1 ? [first, ...rest] : [[...first, ...(rest[0] ?? [])], ...rest.slice(1)]
}

/* Nuxt UI asks for the list of a group by `item-content`, or by the group's own `slot`. */
const ownLists = computed(() =>
  [...new Set(items.flat().map(({ slot }) => (slot ? `${slot}-content` : 'item-content')))].filter(
    (name) => !(name in slots),
  ),
)
</script>

<template>
  <!-- The open tree is kept while the sidebar is collapsed: what was opened by hand stays open, and a menu that started collapsed reads
       `defaultOpen` when it is first drawn open. -->
  <KeepAlive>
    <UNavigationMenu
      v-if="!collapsed"
      v-bind="$attrs"
      orientation="vertical"
      :items="items"
    >
      <template
        v-for="name in Object.keys($slots)"
        #[name]="scope"
      >
        <slot
          :name="name"
          v-bind="scope"
        />
      </template>
    </UNavigationMenu>
  </KeepAlive>
  <!-- The icons are not kept: a list or a tooltip of theirs would stay over a sidebar that the project's code has opened. -->
  <UNavigationMenu
    v-if="collapsed"
    v-bind="$attrs"
    orientation="vertical"
    collapsed
    :items="icons"
  >
    <template
      v-for="name in Object.keys($slots)"
      #[name]="scope"
    >
      <slot
        :name="name"
        v-bind="scope"
      />
    </template>
    <template
      v-for="list in ownLists"
      #[list]="{ item, close }"
    >
      <UNavigationMenu
        orientation="vertical"
        class="max-w-72 min-w-48"
        :items="sectionsOf(item, close)"
        :aria-label="item[labelKey]"
        :label-key="labelKey"
        :color="$attrs['color']"
        :variant="$attrs['variant']"
      >
        <template
          v-for="name in Object.keys($slots).filter((slot) => !slot.startsWith('list-') && !slot.endsWith('content'))"
          #[name]="scope"
        >
          <slot
            :name="name"
            v-bind="scope"
          />
        </template>
      </UNavigationMenu>
    </template>
  </UNavigationMenu>
</template>
