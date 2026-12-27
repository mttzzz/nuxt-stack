<script setup lang="ts">
/* THE WINDOW OF THE PICTURE: the stage with the circle, the zoom, «Так увидят» at three sizes and the save; and the question before the
   picture is taken away. It comes from the network only when `edit.vue` wants it. */

import { useAppConfig } from 'nuxt/app'
import { computed, onBeforeUnmount, shallowRef, useId, useTemplateRef, watch } from 'vue'

import { UButton, UModal, USlider } from '#components'

import { createFailureText } from '../errors/index.ts'
import {
  closestSide,
  type Crop,
  drawSquare,
  encodeSquare,
  encodesWebp,
  type Gesture,
  held,
  moved,
  openPicture,
  pictureProblem,
  release,
  sendPicture,
  wholeCrop,
  widestSide,
} from './client.ts'
import CropStage from './crop-stage.vue'
import { SMALL } from './types.ts'

const { address, title } = defineProps<{
  /** Where the picture is sent and taken away from. */
  address: string
  title: string
}>()
const open = defineModel<boolean>('open', { required: true })
/** The picture chosen, dropped or pasted. */
const file = defineModel<File | undefined>('file', { required: true })
/** The question before the picture is taken away. */
const removing = defineModel<boolean>('removing', { required: true })
const emit = defineEmits<{ saved: [image: string | null]; choose: [] }>()

const PREVIEWS = [64, 40, 24]
const { icons } = useAppConfig().ui
const hintId = useId()
const keysId = useId()

const picture = shallowRef<HTMLCanvasElement>()
const crop = shallowRef<Crop>()
/** Why the chosen file is not on the stage. */
const problem = shallowRef<string>()
/** Why the last save or removal did not happen. */
const failure = shallowRef<string>()
const isBusy = shallowRef(false)

function forget(): void {
  release(picture.value)
  picture.value = undefined
  problem.value = undefined
  failure.value = undefined
}
watch(
  file,
  async (chosen) => {
    if (!chosen) return
    forget()
    try {
      const opened = await openPicture(chosen)
      /* Another file was chosen meanwhile, or the window has gone. */
      if (file.value !== chosen) {
        release(opened)
        return
      }
      crop.value = wholeCrop(opened)
      picture.value = opened
    } catch {
      if (file.value === chosen) problem.value = pictureProblem(chosen)
    }
  },
  { immediate: true },
)
/* After the fade: the stage does not go blank while the window leaves. */
function left(): void {
  if (open.value) return
  forget()
  file.value = undefined
}

const canZoom = computed(() => picture.value !== undefined && widestSide(picture.value) > closestSide(picture.value))
/* The slider goes evenly by times, not by pixels. */
const zoom = computed({
  get: () => {
    const shown = picture.value
    if (!shown || !canZoom.value) return 0
    const widest = widestSide(shown)
    return Math.round((100 * Math.log(widest / crop.value!.side)) / Math.log(widest / closestSide(shown)))
  },
  set: (value: number) => {
    const shown = picture.value!
    const widest = widestSide(shown)
    const side = widest / (widest / closestSide(shown)) ** (value / 100)
    crop.value = held({ ...crop.value!, side }, shown)
  },
})
const move = (gesture: Gesture, diameter: number): void => {
  crop.value = moved(crop.value!, picture.value!, diameter, gesture)
}
/* From and to the middle: the width of the circle does not matter. */
const zoomBy = (factor: number): void => move({ from: { x: 0, y: 0 }, zoom: factor }, 1)

/* The same drawing feeds the previews and the blob. */
const output = document.createElement('canvas')
const previews = useTemplateRef<HTMLCanvasElement[]>('preview')
const isWebp = shallowRef<boolean>()
void encodesWebp().then((answer) => (isWebp.value = answer))
const ground = computed(() => (isWebp.value === false ? '#fff' : undefined))

let frame = 0
function paint(): void {
  frame = 0
  if (!picture.value || !crop.value) return
  drawSquare(output, picture.value, crop.value, ground.value)
  for (const canvas of previews.value ?? []) {
    const side = Math.round(Number(canvas.dataset.avatarPreview) * devicePixelRatio)
    /* Setting the size clears the canvas. */
    canvas.width = canvas.height = side
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(output, 0, 0, side, side)
  }
}
watch([picture, crop, ground, removing], () => (frame ||= requestAnimationFrame(paint)), { flush: 'post' })

const failureText = createFailureText()
/* A second press sends nothing: the button that called is disabled while it spins. */
async function send(make: () => Promise<Blob> | undefined, fallback: string): Promise<void> {
  isBusy.value = true
  failure.value = undefined
  try {
    emit('saved', await sendPicture(address, await make()))
    open.value = false
  } catch (error) {
    failure.value = failureText(error, { fallback })
  } finally {
    isBusy.value = false
  }
}
async function square(): Promise<Blob> {
  const answer = await encodesWebp()
  isWebp.value = answer
  paint()
  return encodeSquare(output, answer)
}
const save = (): Promise<void> => send(square, 'Не удалось сохранить фото')
const remove = (): Promise<void> => send(() => undefined, 'Не удалось убрать фото')
function cancelRemoval(): void {
  failure.value = undefined
  open.value = false
}

/* The first element that takes the focus would be the cross. Here the work comes first: the stage once the photo is on it, «Отмена» of the
   question; until then the window itself. */
const stage = useTemplateRef<{ $el: HTMLElement }>('stage')
const cancel = useTemplateRef<{ $el: HTMLElement }>('cancel')
const content = shallowRef<HTMLElement>()
function onOpenAutoFocus(event: Event): void {
  event.preventDefault()
  content.value = event.target as HTMLElement
  ;(cancel.value?.$el ?? stage.value?.$el ?? content.value).focus()
}
watch(
  stage,
  (shown) => {
    if (shown && document.activeElement === content.value) shown.$el.focus()
  },
  { flush: 'post' },
)

/* While the window is open, a paste and a file dropped anywhere are another picture; a file dropped past the window must not open in the
   tab instead of the portal. And the page behind is not pinched: Safari on iOS zooms it whatever `touch-action` says, unless its own
   gesture events are refused. */
function take(found: File | undefined): void {
  if (!found || isBusy.value) return
  removing.value = false
  file.value = found
}
function paste(event: ClipboardEvent): void {
  const found = event.clipboardData?.files[0]
  if (!found) return
  event.preventDefault()
  take(found)
}
function drop(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  if (event.type === 'drop') take(event.dataTransfer.files[0])
}
const refuse = (event: Event): void => event.preventDefault()
function listen(isOn: boolean): void {
  const method = isOn ? 'addEventListener' : 'removeEventListener'
  window[method]('paste', paste)
  window[method]('dragover', drop)
  window[method]('drop', drop)
  window[method]('gesturestart', refuse)
  window[method]('gesturechange', refuse)
}
watch(open, listen, { immediate: true })
onBeforeUnmount(() => {
  listen(false)
  cancelAnimationFrame(frame)
  release(picture.value)
})
</script>

<template>
  <!-- On a low screen the paddings are smaller. A phone lying on its side has little height: the stage and the controls stand side by
       side there. -->
  <UModal
    v-model:open="open"
    :title="removing ? 'Убрать фото?' : title"
    :description="removing ? 'Вместо фото будут инициалы.' : undefined"
    :dismissible="!isBusy"
    :close="{ 'aria-label': 'Закрыть', disabled: isBusy }"
    :content="{ onOpenAutoFocus }"
    :ui="{
      overlay: 'touch-none',
      content:
        'max-w-md touch-pan-y [@media(max-height:32rem)_and_(orientation:landscape)]:max-w-[min(42rem,calc(100vw-1rem-env(safe-area-inset-left)-env(safe-area-inset-right)))]',
      header: '[@media(max-height:36rem)]:min-h-0 [@media(max-height:36rem)]:py-2',
      close: '[@media(max-height:36rem)]:top-1.5',
      body: '[@media(max-height:36rem)]:py-3',
      footer: 'flex-wrap [@media(max-height:36rem)]:py-3',
    }"
    @after:leave="left"
  >
    <template
      v-if="!removing || failure"
      #body
    >
      <div
        v-if="!removing"
        class="flex flex-col gap-4 [@media(max-height:32rem)_and_(orientation:landscape)]:flex-row [@media(max-height:36rem)]:gap-3"
      >
        <div class="min-w-0 [@media(max-height:32rem)_and_(orientation:landscape)]:flex-1">
          <CropStage
            ref="stage"
            v-if="picture && crop"
            :crop="crop"
            :picture="picture"
            @move="move"
            :aria-describedby="`${hintId} ${keysId}`"
            class="aspect-4/3 max-h-[calc(var(--view-h,100dvh)*0.45)] w-full [@media(max-height:32rem)_and_(orientation:landscape)]:max-h-[calc(var(--view-h,100dvh)*0.9-var(--safe-bottom,0px)-8rem)] [@media(max-height:36rem)_and_(orientation:portrait)]:max-h-[calc(var(--view-h,100dvh)*0.32)]"
          />
          <div
            v-else
            class="flex aspect-4/3 max-h-[calc(var(--view-h,100dvh)*0.45)] w-full items-center justify-center rounded-lg bg-elevated p-4 text-center text-sm"
          >
            <p
              v-if="problem"
              role="alert"
              class="text-error"
            >
              {{ problem }}
            </p>
            <p
              v-else
              role="status"
              class="text-muted"
            >
              Открываем фото…
            </p>
          </div>
        </div>
        <div
          v-if="picture && crop"
          class="flex flex-col gap-3 [@media(max-height:32rem)_and_(orientation:landscape)]:w-64 [@media(max-height:32rem)_and_(orientation:landscape)]:shrink-0"
        >
          <div class="flex items-center gap-2">
            <UButton
              :icon="icons.minus"
              aria-label="Отдалить"
              color="neutral"
              variant="ghost"
              size="sm"
              square
              :disabled="!canZoom"
              @click="zoomBy(1 / 1.2)"
            />
            <USlider
              v-model="zoom"
              :min="0"
              :max="100"
              :step="1"
              :disabled="!canZoom"
              aria-label="Масштаб"
              class="flex-1"
            />
            <UButton
              :icon="icons.plus"
              aria-label="Приблизить"
              color="neutral"
              variant="ghost"
              size="sm"
              square
              :disabled="!canZoom"
              @click="zoomBy(1.2)"
            />
          </div>
          <p
            :id="hintId"
            class="text-sm text-muted [@media(max-height:36rem)]:text-xs"
          >
            Двигайте фото мышью или пальцем: в круге то, что увидят другие.
          </p>
          <p
            :id="keysId"
            class="sr-only"
          >
            С клавиатуры: стрелки двигают фото, плюс и минус меняют масштаб.
          </p>
          <p
            v-if="widestSide(picture) < SMALL"
            class="text-sm text-default"
          >
            Фото меньше 96 пикселей: крупно оно будет размытым.
          </p>
          <div
            aria-hidden="true"
            class="flex items-center gap-3"
          >
            <span class="text-sm whitespace-nowrap text-muted">Так увидят:</span>
            <canvas
              v-for="size in PREVIEWS"
              :key="size"
              ref="preview"
              :data-avatar-preview="size"
              :style="{ width: `${size}px`, height: `${size}px` }"
              class="shrink-0 rounded-full bg-white outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
          </div>
        </div>
      </div>
      <p
        v-if="failure"
        role="alert"
        class="text-sm text-error"
        :class="removing || 'mt-3'"
      >
        {{ failure }}
      </p>
    </template>
    <template #footer>
      <template v-if="removing">
        <UButton
          ref="cancel"
          label="Отмена"
          color="neutral"
          variant="outline"
          class="ms-auto"
          :disabled="isBusy"
          @click="cancelRemoval"
        />
        <UButton
          label="Убрать"
          color="error"
          :loading="isBusy"
          @click="remove"
        />
      </template>
      <template v-else>
        <UButton
          label="Другое фото"
          color="neutral"
          variant="outline"
          :disabled="isBusy"
          @click="emit('choose')"
        />
        <UButton
          label="Сохранить"
          class="ms-auto"
          :loading="isBusy"
          :disabled="!picture"
          @click="save"
        />
      </template>
    </template>
  </UModal>
</template>
