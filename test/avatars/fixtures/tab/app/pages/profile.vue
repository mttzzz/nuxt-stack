<script setup lang="ts">
/* A profile: `?image=`, `?name=`, `?owner=`; `?tall` makes the page scroll; `?window` drops a drawn face onto the block at once. */
import AvatarEdit from '@mttzzz/nuxt-stack/avatars/edit'

const route = useRoute()
const text = (key: string): string | undefined => {
  const value = route.query[key]
  return typeof value === 'string' ? value : undefined
}
const image = ref<string | null>(text('image') ?? null)
/* What `@saved` gave, and the project's own data as it may change. */
const saved: (string | null)[] = []
Object.assign(globalThis, {
  saved,
  setImage: (value: string | null) => (image.value = value),
})

onMounted(async () => {
  if (route.query.window === undefined) return
  const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 600 })
  const context = canvas.getContext('2d')!
  context.fillStyle = '#9db8bd'
  context.fillRect(0, 0, 800, 600)
  context.fillStyle = '#e8ae88'
  context.beginPath()
  context.arc(400, 280, 170, 0, Math.PI * 2)
  context.fill()
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)))
  const data = new DataTransfer()
  data.items.add(new File([blob], 'face.png', { type: 'image/png' }))
  document
    .querySelector('[data-nuxt-stack-avatar-edit]')!
    .dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
})
</script>

<template>
  <main class="mx-auto flex max-w-lg flex-col gap-6 p-4">
    <h1 class="text-xl font-semibold text-highlighted">Профиль</h1>
    <AvatarEdit
      :name="text('name') ?? 'Анна Ковалёва'"
      :image="image"
      :owner="text('owner')"
      @saved="(value: string | null) => saved.push(value)"
    />
    <div
      v-if="route.query.tall !== undefined"
      class="h-[2000px]"
    />
  </main>
</template>
