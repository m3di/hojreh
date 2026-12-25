<script setup lang="ts">
import type { MediaItem } from '~/composables/useUploads'

/** One photo or video, by its reference. Empty is null, or an empty text where null is not allowed. */
const model = defineModel<string | null | undefined>({ required: true })
const props = defineProps<{ kind?: 'image' | 'video', field?: Record<string, unknown>, empty?: null | '' }>()
const { t, pick } = useLanguage()
const { known, need } = useMediaItems()
const open = ref(false)
const item = computed(() => model.value ? known.value[model.value] : undefined)
onServerPrefetch(() => need([model.value]))
onMounted(() => need([model.value]))
watch(model, value => need([value]))

const choose = ([first]: MediaItem[]) => { if (first) model.value = first.ref }
</script>

<template>
  <div class="row">
    <PanelThumb :item="item" />
    <div class="grow">
      <template v-if="model">
        <bdi>{{ item ? item.name || pick(item.alt) || model : model }}</bdi>
        <span
          v-if="item === null"
          class="problem"
        >{{ t('panel.media.gone') }}</span>
      </template>
      <span
        v-else
        class="muted"
      >{{ t('panel.media.empty') }}</span>
    </div>
    <button
      v-bind="field"
      class="button button-quiet"
      type="button"
      @click="open = true"
    >
      {{ t(model ? 'panel.change' : 'panel.choose') }}
    </button>
    <button
      v-if="model"
      class="button button-icon"
      type="button"
      :aria-label="t('panel.remove')"
      @click="model = props.empty === undefined ? null : props.empty"
    >
      <PanelIcon name="trash" />
    </button>
    <PanelMediaPicker
      v-if="open"
      v-model="open"
      :kind="kind"
      @pick="choose"
    />
  </div>
</template>
