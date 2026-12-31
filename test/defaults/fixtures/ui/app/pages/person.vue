<script setup lang="ts">
import { provideAccess } from '@mttzzz/nuxt-stack/access/client'
import SidebarPerson from '@mttzzz/nuxt-stack/sidebar/person'

/* The line of the person as `?session` (JSON) and the other words of the address say. */
const { query } = useRoute()
const session = shallowRef({
  data: query.session === undefined ? null : JSON.parse(String(query.session)),
  error: null,
  isPending: false,
  isRefetching: false,
  async refetch() {
    if (query.session !== undefined && 'over' in query) session.value = { ...session.value, data: null }
  },
})
if (query.session !== undefined) provideAccess({ session, abilities: {} })

/* What the way out answers, one word a press; the last one stays. */
const answers = String(query.answers ?? 'ok').split(',')
const asked = ref<string[]>([])
const leave = (which: string) => async () => {
  asked.value = [...asked.value, which]
  await new Promise((resolve) => setTimeout(resolve, 100))
  const answer = answers.length > 1 ? answers.shift() : answers[0]
  if (answer === 'lost') throw new TypeError('Failed to fetch')
  if (answer === 'unauthorized')
    return {
      failure: {
        kind: 'unauthorized',
        text: 'Нужно войти',
        isOutcomeUnknown: false,
        offline: false,
        cause: null,
      } as const,
    }
  if (answer === 'refused')
    return {
      failure: {
        kind: 'rejected',
        text: 'Визит уже закончен',
        isOutcomeUnknown: false,
        offline: false,
        cause: null,
      } as const,
    }
}
const person = computed(() => ({
  ...('page' in query && { to: '/person/own' }),
  back: leave('back'),
  exit: leave('exit'),
  ...('name' in query && { name: String(query.name) }),
}))
const isOpen = ref(false)
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
      id="person"
      v-model:open="isOpen"
      collapsible
      :default-size="18"
      :ui="{ footer: 'flex-col items-stretch gap-0.5' }"
      data-testid="ours"
    >
      <template #header>
        <UDashboardSidebarCollapse />
      </template>
      <template #default="{ collapsed }">
        <UNavigationMenu
          orientation="vertical"
          :collapsed="collapsed"
          :items="[{ label: 'Заявки', icon: 'i-lucide-check', to: '/person' }]"
        />
      </template>
      <template #footer="{ collapsed }">
        <!-- As the lines of the chat stand there. -->
        <UButton
          icon="i-lucide-check"
          size="md"
          color="neutral"
          variant="ghost"
          :square="collapsed"
          :class="collapsed ? 'justify-center' : 'justify-start'"
          block
          aria-label="Чат"
          data-testid="line"
        >
          <span v-if="!collapsed">Чат</span>
        </UButton>
        <SidebarPerson
          :collapsed="collapsed"
          v-bind="person"
        >
          <template
            v-if="'end' in query"
            #end
          >
            <UButton
              label="1 234,56"
              color="neutral"
              variant="ghost"
              data-testid="money"
              @click="asked.push('money')"
            />
          </template>
        </SidebarPerson>
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar title="Главная">
          <template #right>
            <div data-testid="bar">
              <SidebarPerson
                bar
                v-bind="person"
              />
            </div>
          </template>
        </UDashboardNavbar>
      </template>
      <template #body>
        <output data-testid="asked">{{ asked.join(' ') }}</output>
        <NuxtPage />
      </template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
