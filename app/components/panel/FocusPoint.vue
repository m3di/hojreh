<script setup lang="ts">
/** Chooses what every crop of a photo keeps in view: a tap on the photo, or two sliders for the keyboard. */
interface Point { x: number, y: number }
const model = defineModel<Point | null>({ required: true })
const props = defineProps<{
  src: string
  /** Used while nothing is chosen, such as the point of the picture before a video. */
  start?: Point | null
}>()
const { t } = useLanguage()
const point = computed(() => model.value ?? props.start ?? { x: 50, y: 50 })

const percent = (value: number) => Math.round(Math.min(100, Math.max(0, value * 100)))
function place(event: MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  model.value = { x: percent((event.clientX - box.x) / box.width), y: percent((event.clientY - box.y) / box.height) }
}
/** With a finger only a tap counts, so that the dialog can still be scrolled. */
const drag = (event: PointerEvent) => { if (event.pointerType === 'mouse' && event.buttons === 1) place(event) }
const move = (axis: 'x' | 'y', event: Event) => { model.value = { ...point.value, [axis]: Number((event.target as HTMLInputElement).value) } }
const axes = ['x', 'y'] as const
const CROPS = ['1 / 1', '4 / 5', '16 / 9']
</script>

<template>
  <div
    class="focus-point"
    role="group"
    :aria-label="t('panel.media.focus')"
  >
    <div class="view">
      <!-- Positions count from the same edge in every language, as in the photo. -->
      <div
        class="whole"
        dir="ltr"
        @click="place"
        @pointermove="drag"
      >
        <img
          :src="src"
          alt=""
          draggable="false"
        >
        <span
          class="mark"
          :style="{ insetInlineStart: `${point.x}%`, insetBlockStart: `${point.y}%` }"
        />
      </div>
    </div>
    <div class="side">
      <strong>{{ t('panel.media.focus') }}</strong>
      <p class="muted">
        {{ t('panel.media.focus.hint') }}
      </p>
      <div
        class="crops"
        aria-hidden="true"
      >
        <img
          v-for="ratio in CROPS"
          :key="ratio"
          :src="src"
          alt=""
          :style="{ aspectRatio: ratio, objectPosition: focusPosition(point) }"
        >
      </div>
      <label
        v-for="axis in axes"
        :key="axis"
      >
        {{ t(`panel.media.focus.${axis}`) }}
        <input
          type="range"
          min="0"
          max="100"
          dir="ltr"
          :value="point[axis]"
          @input="move(axis, $event)"
        >
      </label>
      <button
        v-if="model"
        class="button button-quiet"
        type="button"
        @click="model = null"
      >
        {{ t('panel.media.focus.reset') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.focus-point { display: grid; gap: 1rem; }
@media (min-width: 40rem) { .focus-point { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); } }
.view { display: grid; place-items: center; block-size: min(45dvh, 24rem); overflow: hidden; border-radius: 12px; background: var(--color-surface-sunken); }
.whole { position: relative; display: grid; max-block-size: 100%; cursor: crosshair; }
.whole img { display: block; max-inline-size: 100%; max-block-size: min(45dvh, 24rem); user-select: none; }
.mark { position: absolute; inline-size: 28px; block-size: 28px; margin: -14px; border: 3px solid var(--color-surface-raised); border-radius: 50%; outline: 2px solid var(--color-text); pointer-events: none; }
.side { display: grid; align-content: start; justify-items: start; gap: 0.5rem; }
.side p { margin: 0; }
.crops { display: flex; align-items: flex-start; gap: 0.5rem; }
.crops img { block-size: 72px; min-inline-size: 0; border-radius: 8px; object-fit: cover; }
label { display: grid; inline-size: 100%; }
input { inline-size: 100%; min-block-size: 32px; }
</style>
