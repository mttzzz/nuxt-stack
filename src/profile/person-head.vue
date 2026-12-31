<script setup lang="ts">
/* THE HEAD IS THE PERSON: the photo, the name as a heading, who they are here, and under it what the portal knows of them, each changed
   where it stands. It lies on the page itself, without a surface: the tiles are about the portal, this is about you. */

import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { UBadge, UButton, UDropdownMenu, UInput } from '#components'

import PersonAvatar from '../avatars/person.vue'
import PictureChange from '../avatars/picture-change.vue'
import {
  ArrowIcon,
  CameraIcon,
  CheckIcon,
  ExitIcon,
  LockIcon,
  PencilIcon,
  TrashIcon,
  UploadIcon,
} from './board-icons.ts'
import { useProfileContext } from './context.ts'
import { excessOf } from './excess.ts'
import { isLong } from './face.ts'
import type { ProfileFact, ProfilePerson, TextRow } from './types.ts'
import { usePointed } from './use-pointed.ts'
import { useWrite } from './use-write.ts'
import ValueField from './value-field.vue'

const { person, exit = undefined } = defineProps<{ person: ProfilePerson; exit?: (() => unknown) | undefined }>()
const { isVisit, saved, section, row: rowOf } = useProfileContext()

/* Without a name the letters and the colour of the picture are of the address. */
const name = computed(() => person.name.trim() || person.email || '')
const isNameless = computed(() => person.name.trim() === '')
/* A long address goes to the next line before its «@», not in the middle of a word. */
/* A long surname beside «Выйти» would break in the middle on a phone: there the button is its icon alone, and
   the name a little smaller. */
const hasLongWord = computed(() => !isNameless.value && name.value.split(/[\s-]+/u).some(({ length }) => length > 16))
const parts = computed(() => name.value.split(/(?=@)/u))

/* The name is no row: its light goes by a name of its own. */
const NAMING = '@name'
const write = useWrite(() => ({ id: NAMING, label: 'Имя' }))
const canName = computed(() => !isVisit.value && person.naming !== undefined)
/* The heading asks for a name that is not there; where it may not be given, the address is the heading. */
const isInviting = computed(() => isNameless.value && canName.value)
const isAddress = (row: ProfileFact): row is TextRow =>
  row.kind === 'text' && person.email !== undefined && row.value === person.email
/* The address said by the heading is not said again under it, unless it is changed there. */
const said = computed(() =>
  isNameless.value && !isInviting.value
    ? person.facts?.filter(isAddress).find(({ save, confirm }) => isVisit.value || !(save || confirm))
    : undefined,
)
const facts = computed(() => (person.facts ?? []).filter((row) => row !== said.value))

/* An address that names a fact and no section leads here. One the portal needs and does not have is typed at once, but only once: a person
   who gave it up and comes back from a section is not asked again. */
const root = useTemplateRef<HTMLElement>('root')
const fields = useTemplateRef<{ ask: (id: string) => void }[]>('fields')
const named = computed(() =>
  section.value === undefined ? facts.value.find(({ id }) => id === rowOf.value)?.id : undefined,
)
const asked = new Set<string>()
const pointed = usePointed(root, named, (id) => {
  if (asked.has(id)) return
  asked.add(id)
  for (const field of fields.value ?? []) field.ask(id)
})
const isUnsaid = computed(() => isInviting.value && !facts.value.some(isAddress))
const locked = computed(() => person.nameLocked ?? said.value?.locked)
const isNaming = shallowRef(false)
const drafts = ref<Record<string, string>>({})
const isBlank = computed(() => person.naming?.fields.some(({ id }) => !drafts.value[id]?.trim()))
const excess = computed(() =>
  person.naming?.fields.map(({ id, max }) => excessOf(drafts.value[id]?.trim() ?? '', max)).find(Boolean),
)
/* A write that ends after the field was given up and opened again must not close the new one. */
let session = 0
const nameButton = useTemplateRef<HTMLButtonElement>('nameButton')

function startName(): void {
  session += 1
  drafts.value = Object.fromEntries((person.naming?.fields ?? []).map(({ id, value }) => [id, value]))
  write.forget()
  isNaming.value = true
}
async function closeName(): Promise<void> {
  isNaming.value = false
  await nextTick()
  nameButton.value?.focus()
}
async function saveName(): Promise<void> {
  const { naming } = person
  if (!naming || isBlank.value || excess.value !== undefined) return
  const values = Object.fromEntries(naming.fields.map(({ id }) => [id, drafts.value[id]!.trim()]))
  if (naming.fields.every(({ id, value }) => values[id] === value)) {
    await closeName()
    return
  }
  const mine = session
  if ((await write.run(() => naming.save(values))) && mine === session && isNaming.value) await closeName()
}

/* What was chosen here, until the portal's own data brings it. */
const chosen = shallowRef<string | null>()
watch(
  () => person.image,
  () => (chosen.value = undefined),
)
const image = computed(() => (chosen.value === undefined ? (person.image ?? null) : chosen.value))
const picture = useTemplateRef<{
  choose: () => void
  show: (file: File | undefined) => Promise<void>
  isLoading: boolean
  isUnopened: boolean
}>('picture')
const canPhoto = computed(() => !isVisit.value && person.hasPhotoEdit === true)
const photoItems = [
  [
    { label: 'Изменить фото', icon: UploadIcon, onSelect: () => picture.value?.choose() },
    { label: 'Убрать фото', icon: TrashIcon, onSelect: () => void picture.value?.show(undefined) },
  ],
]
function photoSaved(next: string | null): void {
  chosen.value = next
  void person.onPhoto?.(next)
}

/* The corner is of «Выйти»: neither the name nor its form comes under it. A press meant for «Сохранить» that came twice would sign out. */
const corner = computed(() => {
  if (!exit || isVisit.value) return undefined
  return hasLongWord.value ? 'pe-24 @max-[399px]:pe-12' : 'pe-24 @max-[339px]:pe-12'
})
</script>

<template>
  <section
    ref="root"
    class="@container relative min-w-0 pb-1 @min-[640px]:pb-2"
    aria-label="Вы на портале"
  >
    <div
      class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3.5 gap-y-4 @min-[640px]:gap-x-5 @min-[640px]:gap-y-0"
    >
      <div class="relative @min-[640px]:row-span-2">
        <PersonAvatar
          :name="name"
          :image="image"
          :size="88"
          class="size-16! text-2xl! @max-[400px]:size-14! @min-[640px]:size-22! @min-[640px]:text-3xl!"
        />
        <UDropdownMenu
          v-if="canPhoto && image"
          :items="photoItems"
          :content="{ align: 'start' }"
          :ui="{ item: 'max-sm:min-h-10 pointer-coarse:min-h-10' }"
        >
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="CameraIcon"
            aria-label="Фото: изменить или убрать"
            :loading="picture?.isLoading"
            class="absolute -right-1 -bottom-1 rounded-full bg-default shadow-xs after:absolute after:-inset-2"
          />
        </UDropdownMenu>
      </div>

      <div class="min-w-0 pt-0.5 @min-[640px]:pt-2">
        <form
          v-if="isNaming && person.naming"
          class="flex flex-wrap items-center gap-2"
          :class="corner"
          @submit.prevent="saveName"
          @keydown.esc.stop.prevent="closeName"
        >
          <UInput
            v-for="(field, at) in person.naming.fields"
            :key="field.id"
            v-model="drafts[field.id]"
            :autofocus="at === 0"
            :aria-label="field.label"
            :placeholder="field.label"
            size="lg"
            class="w-44 max-w-full"
            :ui="{ base: 'max-sm:min-h-10 pointer-coarse:min-h-10' }"
          />
          <UButton
            type="submit"
            label="Сохранить"
            class="max-sm:min-h-10 pointer-coarse:min-h-10"
            :loading="write.isRunning.value"
            :disabled="isBlank || excess !== undefined"
          />
          <UButton
            color="neutral"
            variant="ghost"
            label="Отмена"
            class="max-sm:min-h-10 pointer-coarse:min-h-10"
            @click="closeName"
          />
        </form>
        <h2
          v-else
          class="text-xl/7 font-semibold tracking-tight text-balance text-highlighted @max-[339px]:text-lg/6 @min-[640px]:text-2xl/8"
          :class="[corner, hasLongWord && '@max-[399px]:text-lg/6']"
        >
          <!-- The pencil goes after the last word, however many lines the name takes. -->
          <button
            v-if="canName"
            ref="nameButton"
            type="button"
            class="group/name -ms-1.5 max-w-[calc(100%+0.375rem)] cursor-pointer rounded-lg px-1.5 text-start wrap-anywhere outline-primary transition-colors hover:bg-elevated focus-visible:outline-2 max-sm:min-h-10 pointer-coarse:min-h-10"
            :class="saved === NAMING && 'nuxt-stack-lit'"
            @click="startName"
          >
            <template v-if="isInviting">Добавьте имя</template>
            <template v-else>{{ name }}<span class="sr-only">. Изменить имя</span></template>
            <CheckIcon
              v-if="saved === NAMING"
              class="ms-1.5 inline-block size-5 align-[-0.15em] text-success"
            />
            <PencilIcon
              v-else
              class="ms-1.5 inline-block size-4 align-[-0.1em] text-dimmed transition-colors group-hover/name:text-toned"
            />
          </button>
          <span
            v-else
            class="wrap-anywhere"
            ><template
              v-for="(part, at) in parts"
              :key="at"
              ><wbr v-if="at" />{{ part }}</template
            ></span
          >
        </h2>
        <p
          v-if="isNaming && person.naming?.hint"
          class="mt-1.5 text-xs text-toned"
        >
          {{ person.naming.hint }}
        </p>
        <p
          v-if="(isNaming && excess) || write.failure.value"
          role="alert"
          class="mt-1.5 text-sm text-error"
        >
          {{ (isNaming && excess) || write.failure.value }}
        </p>
        <p
          v-if="isUnsaid && person.email"
          class="mt-1 text-sm wrap-anywhere text-toned"
        >
          {{ person.email }}
        </p>
        <p
          v-if="person.words?.length"
          class="mt-1 text-sm text-pretty wrap-anywhere text-toned"
        >
          <template
            v-for="(word, at) in person.words"
            :key="word"
            ><span
              v-if="at"
              class="mx-1.5 text-dimmed"
              aria-hidden="true"
              >·</span
            >{{ word }}</template
          >
        </p>
        <p
          v-if="locked"
          class="mt-1 flex items-start gap-1.5 text-xs text-toned"
        >
          <LockIcon class="mt-0.5 size-3 shrink-0" />{{ locked }}
        </p>
        <UButton
          v-if="canPhoto && !image"
          size="xs"
          color="neutral"
          variant="outline"
          :icon="UploadIcon"
          label="Загрузить фото"
          class="mt-2.5 max-sm:min-h-10 pointer-coarse:min-h-10"
          :loading="picture?.isLoading"
          @click="picture?.choose()"
        />
        <p
          v-if="picture?.isUnopened"
          role="alert"
          class="mt-1.5 text-sm text-error"
        >
          Не открылось: нет связи. Обновите страницу, когда она вернётся.
        </p>
      </div>

      <!-- A narrow head sets the facts two in a row: it must not take the whole screen. In the narrowest a half has
           no room for a phone number. -->
      <dl
        v-if="facts.length > 0"
        class="col-span-2 grid min-w-0 grid-flow-dense gap-x-4 gap-y-3 @max-[327px]:grid-cols-1! @min-[400px]:flex @min-[400px]:flex-wrap @min-[400px]:gap-x-8 @min-[640px]:col-span-1 @min-[640px]:col-start-2 @min-[640px]:mt-4 @min-[640px]:grid @min-[640px]:max-w-2xl"
        :class="facts.length > 1 ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <div
          v-for="row in facts"
          :key="row.id"
          :data-row="row.id"
          class="flex min-w-0 flex-col items-start rounded-lg transition-[background-color,box-shadow] duration-700 motion-reduce:transition-none"
          :class="[
            isLong(row, isVisit) && facts.length > 1 && 'col-span-2 @max-[327px]:col-span-1 @min-[400px]:col-span-1',
            pointed === row.id &&
              'bg-primary/8 shadow-[0_0_0_0.375rem_color-mix(in_oklab,var(--ui-primary)_8%,transparent)]',
          ]"
        >
          <dt class="text-xs text-toned">{{ row.label }}</dt>
          <dd class="mt-0.5 flex max-w-full min-w-0 flex-col items-start">
            <ValueField
              v-if="row.kind !== 'link'"
              ref="fields"
              :row="row"
              is-bare
            />
            <UButton
              v-else
              :to="row.to"
              color="neutral"
              variant="ghost"
              :trailing-icon="ArrowIcon"
              class="-ms-1.5 max-w-[calc(100%+0.375rem)] px-1.5 text-start text-sm font-medium wrap-anywhere text-highlighted max-sm:min-h-10 pointer-coarse:min-h-10"
            >
              {{ row.value ?? 'Открыть' }}
              <UBadge
                v-if="row.count"
                :label="row.count"
                size="sm"
                class="rounded-full tabular-nums"
              />
            </UButton>
          </dd>
        </div>
      </dl>
    </div>
    <!-- The way out stands in the corner of the head and is the last thing of it for the keyboard. Gone while the name is typed: it would take
         what is typed along. -->
    <UButton
      v-if="exit && !isVisit && !isNaming"
      color="neutral"
      variant="ghost"
      :icon="ExitIcon"
      label="Выйти"
      loading-auto
      :ui="{ label: hasLongWord ? '@max-[399px]:sr-only' : '@max-[339px]:sr-only' }"
      class="absolute top-0 right-0 justify-center max-sm:min-h-10 max-sm:min-w-10 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
      @click="() => exit?.()"
    />
    <PictureChange
      v-if="canPhoto"
      ref="picture"
      :name="name"
      @saved="photoSaved"
    />
  </section>
</template>
