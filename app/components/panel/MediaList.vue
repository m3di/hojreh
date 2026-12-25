<script setup lang="ts">
import { moveItem } from '~/forms/values'
import type { MediaItem } from '~/composables/useUploads'

/** The photos and videos of a product in their order, by dragging or with buttons. */
const model = defineModel<string[]>({ required: true })
const { t, pick, language } = useLanguage()
const { known, need } = useMediaItems()
const open = ref(false)
onServerPrefetch(() => need(model.value))
onMounted(() => need(model.value))
watch(model, value => need(value))

const { dragging, start, dropAt } = useDrag({ layout: 'grid', onDrop: (key, target, place) =>
  void (model.value = moveItem(model.value, model.value.indexOf(key), dropIndex(model.value, key, target, place))) })
const move = (index: number, by: number) => void (model.value = moveItem(model.value, index, index + by))
const add = (items: MediaItem[]) => void (model.value = [...new Set([...model.value, ...items.map(item => item.ref)])])
const nameOf = (ref: string) => known.value[ref]?.name || pick(known.value[ref]?.alt ?? {}) || ref
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
</script>

<template>
  <div class="stack">
    <ul
      v-if="model.length"
      class="photos"
      data-drag-list
    >
      <li
        v-for="(ref, index) in model"
        :key="ref"
        :data-drag-item="ref"
        :data-drop="dropAt(ref)"
        :data-dragging="dragging === ref || undefined"
      >
        <div class="picture">
          <PanelThumb
            :item="known[ref]"
            size="fill"
          />
          <span class="badge place">{{ index === 0 ? t('panel.product.media.first') : number(index + 1) }}</span>
          <PanelDragHandle
            class="handle"
            @pointerdown="start(ref, $event)"
          />
        </div>
        <div class="buttons">
          <button
            class="button button-icon"
            type="button"
            :disabled="index === 0"
            :aria-label="t('panel.move.earlier', { name: nameOf(ref) })"
            @click="move(index, -1)"
          >
            <PanelIcon
              name="next"
              class="turned"
            />
          </button>
          <button
            class="button button-icon"
            type="button"
            :aria-label="t('panel.remove.name', { name: nameOf(ref) })"
            @click="model = model.filter(item => item !== ref)"
          >
            <PanelIcon name="close" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :disabled="index === model.length - 1"
            :aria-label="t('panel.move.later', { name: nameOf(ref) })"
            @click="move(index, 1)"
          >
            <PanelIcon name="next" />
          </button>
        </div>
      </li>
    </ul>
    <button
      class="button button-quiet add"
      type="button"
      @click="open = true"
    >
      <PanelIcon name="plus" />{{ t('panel.product.media.add') }}
    </button>
    <PanelMediaPicker
      v-if="open"
      v-model="open"
      multiple
      :taken="model"
      @pick="add"
    />
  </div>
</template>

<style scoped>
.photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
li { border-radius: 12px; }
.picture { position: relative; }
.place { position: absolute; inset-block-start: 6px; inset-inline-start: 6px; }
.handle { position: absolute; inset-block-start: 0; inset-inline-end: 0; }
.panel .place { background: var(--color-surface-raised); color: var(--color-text); }
.buttons { display: flex; justify-content: space-between; }
.turned { rotate: 180deg; }
.add { justify-self: start; }
</style>
