<script setup lang="ts">
/* Fifty people. `?faces` gives each a picture, `?shots` only some of the first, `?far` puts most of them a long way down, `?extras` shows the
   other forms of a picture. */
import { avatarProps } from '@mttzzz/nuxt-stack/avatars/names'
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'

const NAMES = [
  'Анна Ковалёва',
  'Дмитрий Сидоров',
  'Мария Петрова',
  'Игорь Орлов',
  'Елена Кузнецова',
  'Павел Смирнов',
  'Ольга Васильева',
  'Сергей Морозов',
  'Юлия Новикова',
  'Артём Волков',
]
const ROLES = ['Менеджер', 'Склад', 'Дизайнер', 'Монтаж', 'Бухгалтер']

const route = useRoute()
const hash = (at: number): string => at.toString(16).padStart(64, '0')
const picture = (at: number): string => `/api/avatars/${hash(at)}.webp`
const people = Array.from({ length: 50 }, (_, at) => ({
  id: at,
  name: NAMES[at % NAMES.length]!,
  role: ROLES[at % ROLES.length]!,
  image:
    route.query.faces !== undefined || (route.query.shots !== undefined && [0, 2, 4, 6].includes(at))
      ? picture(at)
      : null,
}))
const isFar = route.query.far !== undefined
const SIZES = ['3xs', '2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'] as const
</script>

<template>
  <main class="mx-auto max-w-sm p-4">
    <h1 class="mb-3 text-xl font-semibold text-highlighted">Люди</h1>
    <section
      v-if="route.query.extras !== undefined"
      class="mb-6 flex flex-col gap-4"
    >
      <div
        class="flex flex-wrap items-center gap-2"
        data-sizes
      >
        <PersonAvatar
          v-for="size in SIZES"
          :key="size"
          name="Мария Петрова"
          :size="size"
        />
        <span data-testid="px">
          <PersonAvatar
            name="Мария Петрова"
            :size="96"
            :image="picture(1)"
          />
        </span>
        <span data-testid="px-initials">
          <PersonAvatar
            name="Пётр Орлов"
            :size="64"
          />
        </span>
      </div>
      <UAvatarGroup
        size="xl"
        :max="3"
        data-testid="group"
      >
        <PersonAvatar
          v-for="person in people.slice(0, 5)"
          :key="person.id"
          :name="person.name"
        />
      </UAvatarGroup>
      <div class="flex items-center gap-4">
        <span data-testid="chip">
          <UChip>
            <PersonAvatar name="Игорь Орлов" />
          </UChip>
        </span>
        <PersonAvatar
          name="Игорь Орлов"
          alt="Фото: Игорь Орлов"
          data-testid="alone"
        />
        <span data-testid="broken">
          <PersonAvatar
            name="Ольга Сидорова"
            :image="picture(999)"
          />
        </span>
        <span data-testid="elsewhere">
          <PersonAvatar
            name="Юлия Ким"
            image="/pictures/elsewhere.png"
          />
        </span>
        <span data-testid="email">
          <PersonAvatar name="ivan.petrov@example.com" />
        </span>
        <span data-testid="nameless">
          <PersonAvatar name="" />
        </span>
      </div>
    </section>
    <template v-if="route.query.extras !== undefined">
      <p
        v-for="image in [null, picture(1)]"
        :key="String(image)"
        class="text-sm"
        data-line
      >
        <span class="inline-flex items-center gap-1">
          <PersonAvatar
            name="Анна Ковалёва"
            :image="image"
            size="2xs"
          />
          <span data-name>Анна</span>
        </span>
      </p>
      <span data-testid="props">
        <UAvatar v-bind="avatarProps('Игорь Орлов')" />
        <UAvatar v-bind="avatarProps('Игорь Орлов', picture(2))" />
      </span>
    </template>
    <ul class="flex flex-col divide-y divide-default">
      <li
        v-for="(person, at) in people"
        :key="person.id"
        class="flex items-center gap-3 py-2.5"
        :class="isFar && at === 10 && 'mt-[20000px]'"
        data-person
      >
        <PersonAvatar
          :name="person.name"
          :image="person.image"
          size="xl"
        />
        <span class="min-w-0">
          <span class="block truncate font-medium text-highlighted">{{ person.name }}</span>
          <span class="block text-sm text-muted">{{ person.role }}</span>
        </span>
      </li>
    </ul>
  </main>
</template>
