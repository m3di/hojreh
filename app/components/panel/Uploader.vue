<script setup lang="ts">
import { MEDIA_TYPES } from '~/composables/useUploads'
import type { MediaItem, MediaUpload } from '~/composables/useUploads'

/** Adds photos and videos: chosen, dropped, or from a link. Tells about each finished one. */
const props = defineProps<{ kind?: 'image' | 'video' }>()
const emit = defineEmits<{ added: [MediaItem] }>()
const { t, language } = useLanguage()
const operation = useOperation()
const uploads = useUploads()
const list = computed(() => uploads?.uploads.value ?? [])
const accept = computed(() => props.kind ? MEDIA_TYPES.split(',').filter(type => type.startsWith(props.kind!)).join(',') : MEDIA_TYPES)
const isOver = ref(false)

// Only what finishes from now on: earlier ones were told already.
if (uploads) {
  let told = uploads.finished.value.length
  watch(uploads.finished, (items) => {
    items.slice(told).forEach(item => emit('added', item))
    told = items.length
  })
}

function choose(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.files?.length) uploads?.queue.add(input.files)
  // The same file can then be chosen again.
  input.value = ''
}
function drop(event: DragEvent) {
  isOver.value = false
  const files = event.dataTransfer?.files
  if (files?.length) uploads?.queue.add(files)
}

const percent = (value: number) => new Intl.NumberFormat(language.value, { style: 'percent' }).format(value)
const stateText = (upload: MediaUpload) => {
  switch (upload.state) {
    case 'waiting': return t('panel.upload.waiting')
    case 'sending': return percent(upload.progress)
    case 'processing': return t('panel.upload.processing')
    case 'done': return t('panel.upload.done')
    default: return ''
  }
}
const failure = (upload: MediaUpload) => describeFailure(upload.error)

interface Size { width: number | null, height: number | null }
/** By upload: two videos can ask at once. */
const sizes = ref<Record<number, Size>>({})
const sizeOf = (id: number): Size => sizes.value[id] ?? { width: null, height: null }
const setSize = (id: number, change: Partial<Size>) => void (sizes.value = { ...sizes.value, [id]: { ...sizeOf(id), ...change } })
const isSize = (value: number | null): value is number => value !== null && Number.isInteger(value) && value >= 16
function sendSize(id: number) {
  const { width, height } = sizeOf(id)
  if (isSize(width) && isSize(height)) uploads?.queue.retry(id, { width, height })
}

const link = ref('')
const { busy, problem, act } = useAction()
const importLink = () => act(async () => {
  emit('added', await operation('media.import', { url: link.value.trim() }))
  link.value = ''
})
</script>

<template>
  <div class="stack">
    <label
      class="drop"
      :class="{ over: isOver }"
      @dragover.prevent="isOver = true"
      @dragleave="isOver = false"
      @drop.prevent="drop"
    >
      <PanelIcon name="upload" />
      <strong>{{ t(kind === 'image' ? 'panel.upload.images' : kind === 'video' ? 'panel.upload.videos' : 'panel.upload.files') }}</strong>
      <small class="muted">{{ t('panel.upload.hint') }}</small>
      <input
        class="visually-hidden"
        type="file"
        multiple
        :accept="accept"
        @change="choose"
      >
    </label>

    <ul
      v-if="list.length"
      class="list"
      :aria-label="t('panel.upload.list')"
    >
      <li
        v-for="upload in list"
        :key="upload.id"
        class="item"
      >
        <PanelThumb :item="upload.result" />
        <div class="item-text">
          <bdi>{{ upload.source.name }}</bdi>
          <small v-if="stateText(upload)">{{ stateText(upload) }}</small>
          <progress
            v-if="upload.state === 'sending' || upload.state === 'processing'"
            :value="upload.state === 'sending' ? upload.progress : undefined"
            :aria-label="upload.source.name"
          />
          <FormError
            v-if="upload.state === 'failed'"
            :message="failure(upload)"
          />
          <form
            v-if="upload.state === 'needs-size'"
            class="stack"
            @submit.prevent="sendSize(upload.id)"
          >
            <p>{{ t('panel.upload.size') }}</p>
            <div class="row">
              <PanelField
                v-slot="{ field }"
                :label="t('panel.upload.width')"
              >
                <PanelNumberInput
                  :model-value="sizeOf(upload.id).width"
                  v-bind="field"
                  @update:model-value="setSize(upload.id, { width: $event })"
                />
              </PanelField>
              <PanelField
                v-slot="{ field }"
                :label="t('panel.upload.height')"
              >
                <PanelNumberInput
                  :model-value="sizeOf(upload.id).height"
                  v-bind="field"
                  @update:model-value="setSize(upload.id, { height: $event })"
                />
              </PanelField>
            </div>
            <button
              class="button"
              :disabled="!isSize(sizeOf(upload.id).width) || !isSize(sizeOf(upload.id).height)"
            >
              {{ t('panel.upload.send') }}
            </button>
          </form>
        </div>
        <button
          v-if="upload.state === 'failed'"
          class="button button-quiet"
          type="button"
          @click="uploads?.queue.retry(upload.id)"
        >
          {{ t('panel.retry') }}
        </button>
        <button
          class="button button-icon"
          type="button"
          :aria-label="t(upload.state === 'done' ? 'panel.upload.hide' : 'panel.upload.cancel', { name: upload.source.name })"
          @click="uploads?.queue.remove(upload.id)"
        >
          <PanelIcon name="close" />
        </button>
      </li>
    </ul>

    <details>
      <summary>{{ t('panel.upload.link') }}</summary>
      <form
        class="stack"
        @submit.prevent="importLink"
      >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.upload.link.label')"
          :hint="t('panel.upload.link.hint')"
          :problem="problem"
        >
          <input
            v-bind="field"
            v-model="link"
            type="text"
            inputmode="url"
            dir="ltr"
            maxlength="2000"
            placeholder="https://"
            required
          >
        </PanelField>
        <button
          class="button button-quiet"
          :disabled="busy || !link.trim()"
        >
          {{ busy ? t('panel.upload.link.busy') : t('panel.upload.link.submit') }}
        </button>
      </form>
    </details>
  </div>
</template>

<style scoped>
.drop { display: grid; justify-items: center; gap: 0.25rem; padding: 1.25rem; border: 2px dashed var(--color-border-control); border-radius: 14px; text-align: center; cursor: pointer; }
.drop.over { border-color: var(--color-primary); background: var(--color-primary-soft); color: var(--color-on-primary-soft); }
.drop:focus-within { outline: 2px solid var(--color-focus); outline-offset: 2px; }
progress { inline-size: 100%; block-size: 6px; accent-color: var(--color-primary); }
</style>
