<script setup lang="ts">
import type { MediaItem } from '~/composables/useUploads'

/** Chooses photos and videos from the library, or adds new ones on the way. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ kind?: 'image' | 'video', multiple?: boolean, taken?: string[] }>()
const emit = defineEmits<{ pick: [MediaItem[]] }>()
const { t, pick: textOf } = useLanguage()
const operation = useOperation()
const { remember } = useMediaItems()
const { busy, problem, act } = useAction()
const can = useCan()

const items = shallowRef<MediaItem[]>([])
const next = ref<string | null>(null)
const name = ref('')
const chosen = shallowRef<MediaItem[]>([])

const load = (more = false) => act(async () => {
  const page = await operation('media.list', {
    kind: props.kind, name: name.value.trim() || undefined, before: more ? next.value ?? undefined : undefined, limit: 24,
  })
  items.value = more ? [...items.value, ...page.items] : page.items
  next.value = page.next
})
watch(open, (isOpen) => {
  if (!isOpen) return
  chosen.value = []
  void load()
}, { immediate: true })

function finish(list: MediaItem[]) {
  remember(list)
  emit('pick', list)
  open.value = false
}
const isChosen = (item: MediaItem) => chosen.value.some(({ ref }) => ref === item.ref)
function tap(item: MediaItem) {
  if (!props.multiple) return finish([item])
  chosen.value = isChosen(item) ? chosen.value.filter(({ ref }) => ref !== item.ref) : [...chosen.value, item]
}
function added(item: MediaItem) {
  if (!open.value || items.value.some(({ ref }) => ref === item.ref)) return
  items.value = [item, ...items.value]
  if (props.kind && item.kind !== props.kind) return
  // Whoever uploads here wants to use it here.
  if (props.multiple) chosen.value = [...chosen.value, item]
  else finish([item])
}
</script>

<template>
  <PanelDialog
    v-model="open"
    wide
    :title="t(kind === 'image' ? 'panel.picker.image' : kind === 'video' ? 'panel.picker.video' : 'panel.picker.media')"
  >
    <PanelUploader
      v-if="can('media.write')"
      :kind="kind"
      @added="added"
    />
    <form
      class="row"
      role="search"
      @submit.prevent="load()"
    >
      <input
        v-model="name"
        class="grow"
        type="search"
        maxlength="120"
        :aria-label="t('panel.media.search')"
        :placeholder="t('panel.media.search')"
      >
      <button class="button button-quiet">
        {{ t('panel.search') }}
      </button>
    </form>
    <FormError :message="problem" />
    <p
      v-if="!busy && !items.length"
      class="muted"
    >
      {{ t('panel.media.none') }}
    </p>
    <ul class="media-grid">
      <li
        v-for="item in items"
        :key="item.ref"
      >
        <button
          type="button"
          class="pick"
          :aria-pressed="multiple ? isChosen(item) : undefined"
          :disabled="taken?.includes(item.ref)"
          :aria-label="item.name || textOf(item.alt) || item.ref"
          @click="tap(item)"
        >
          <PanelThumb
            :item="item"
            size="fill"
          />
          <span
            v-if="isChosen(item)"
            class="tick"
          ><PanelIcon name="check" /></span>
        </button>
      </li>
    </ul>
    <button
      v-if="next"
      class="button button-quiet"
      type="button"
      :disabled="busy"
      @click="load(true)"
    >
      {{ t('panel.more') }}
    </button>
    <div
      v-if="multiple"
      class="done"
    >
      <button
        class="button"
        type="button"
        :disabled="!chosen.length"
        @click="finish(chosen)"
      >
        {{ t('panel.picker.use', { count: chosen.length }) }}
      </button>
    </div>
  </PanelDialog>
</template>

<style scoped>
.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr)); gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.pick { position: relative; display: block; inline-size: 100%; padding: 0; border: 3px solid transparent; border-radius: 13px; background: none; cursor: pointer; }
.pick[aria-pressed='true'] { border-color: var(--color-primary); }
.pick:disabled { opacity: 0.35; cursor: default; }
.tick { position: absolute; inset-block-start: 4px; inset-inline-end: 4px; display: grid; padding: 3px; border-radius: 50%; background: var(--color-primary); color: var(--color-on-primary); }
.done { position: sticky; inset-block-end: -1rem; padding-block: 0.75rem; background: var(--color-surface-raised); }
.done .button { inline-size: 100%; }
</style>
