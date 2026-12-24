<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Translated } from '#shared/translated'
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import type { MediaItem } from '~/composables/useUploads'
import type { Problem } from '~/utils/failure'

/** One photo or video: how it looks, what it is called, where it is used, and deleting it. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ media: string }>()
const emit = defineEmits<{ changed: [MediaItem], removed: [string] }>()
const { t, pick, date, language } = useLanguage()
const operation = useOperation()
const can = useCan()
const { languages } = useContentLanguage()
const { confirm } = useConfirm()
const { done } = useToast()
const { busy, problem, act } = useAction()

type Detail = Serialized<OperationOutput<'media.get'>>
const item = shallowRef<Detail | null>(null)
const form = reactive<{ name: string, alt: Translated, poster: string | null, focus: Detail['focus'] }>({ name: '', alt: {}, poster: null, focus: null })
const fields = ref<Record<string, Problem>>({})

const load = () => act(async () => {
  item.value = await operation('media.get', { media: props.media })
  Object.assign(form, { name: item.value.name ?? '', alt: { ...item.value.alt }, poster: item.value.poster?.ref ?? null, focus: item.value.focus })
})
onMounted(load)

const source = computed(() => item.value?.files.at(-1)?.url)
/** What the point to keep in view is chosen on. A video without a picture has none. */
const still = computed(() => can('media.write') ? item.value?.kind === 'video' ? item.value.poster?.url : source.value : null)
const number = (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(language.value, { maximumFractionDigits: 1, ...options }).format(value)
const facts = computed(() => {
  const { value } = item
  if (!value) return []
  const bytes = value.files.at(-1)?.bytes
  return [
    value.width && value.height ? t('panel.media.size', { width: value.width, height: value.height }) : null,
    value.durationMs ? t('panel.media.duration', { seconds: number(value.durationMs / 1000) }) : null,
    bytes ? t('panel.media.megabytes', { size: number(Math.max(0.01, bytes / 1024 / 1024), { maximumFractionDigits: 2 }) }) : null,
    t('panel.media.added', { date: date(value.createdAt) }),
  ].filter(fact => fact !== null)
})

const save = () => act(async () => {
  fields.value = {}
  try {
    const alt = Object.fromEntries(languages.value.map(code => [code, form.alt[code]?.trim() || null]))
    const isVideo = item.value?.kind === 'video'
    const saved = await operation('media.update', { media: props.media, name: form.name.trim() || null, alt, focus: form.focus, ...isVideo ? { poster: form.poster } : {} })
    emit('changed', saved)
    done('panel.media.saved')
    open.value = false
  }
  catch (error) {
    fields.value = fieldProblems(error)
    throw error
  }
})

type Place = Detail['places'][number]
function linkOf({ reference, product }: Place): string {
  if (product) return `/panel/products/${product}`
  if (reference.startsWith('C-')) return `/panel/categories/${reference}`
  if (reference.startsWith('M-')) return `/panel/media?item=${reference}`
  return reference === 'settings' ? '/panel/settings' : '/panel/theme/home'
}
function placeName({ reference, title }: Place): string {
  if (reference === 'theme/draft') return t('panel.media.place.draft')
  if (reference === 'theme/published') return t('panel.media.place.published')
  if (reference === 'settings') return t('panel.settings.title')
  const name = title ? pick(title) : reference
  if (reference.startsWith('V-')) return t('panel.media.place.variant', { name })
  if (reference.startsWith('C-')) return t('panel.media.place.category', { name })
  return reference.startsWith('M-') ? t('panel.media.place.poster', { name }) : name
}

async function remove() {
  const name = item.value?.name || props.media
  if (!await confirm({
    title: { key: 'panel.media.delete.title', values: { name } },
    lines: [{ key: 'panel.media.delete.text' }],
    confirm: 'panel.delete.forever',
    danger: true,
  })) return
  await act(async () => {
    try {
      await operation('media.delete', { media: props.media })
    }
    catch (error) {
      // Somebody started to use it meanwhile. The places are named again.
      if (apiFailure(error).details?.reason === 'in_use') item.value = await operation('media.get', { media: props.media })
      throw error
    }
    emit('removed', props.media)
    done('panel.media.deleted', { name })
    open.value = false
  })
}
</script>

<template>
  <PanelDialog
    v-model="open"
    wide
    :title="item?.name || media"
  >
    <FormError :message="problem" />
    <div
      v-if="item?.kind !== 'image' || !still"
      class="view"
    >
      <video
        v-if="item?.kind === 'video'"
        :src="source"
        :poster="item.poster?.url ?? undefined"
        controls
        playsinline
        preload="metadata"
      />
      <img
        v-else-if="item"
        :src="source"
        :alt="pick(item.alt)"
      >
    </div>
    <PanelFocusPoint
      v-if="item && still"
      v-model="form.focus"
      :src="still"
      :start="item.poster?.focus"
    />
    <template v-if="item">
      <p class="muted">
        {{ facts.join(' · ') }}
      </p>
      <form
        class="stack"
        novalidate
        @submit.prevent="save"
      >
        <PanelField
          v-for="(code, index) in languages"
          :key="code"
          v-slot="{ field }"
          :label="t('panel.media.alt', { language: LANGUAGES[code].name })"
          :hint="index === 0 ? t('panel.media.alt.hint') : null"
          :problem="fields[`alt.${code}`]"
        >
          <input
            v-bind="field"
            v-model="form.alt[code]"
            :lang="code"
            :dir="LANGUAGES[code].dir"
            :readonly="!can('media.write')"
            maxlength="300"
          >
        </PanelField>
        <PanelField
          v-slot="{ field }"
          optional
          :label="t('panel.media.name')"
          :hint="t('panel.media.name.hint')"
          :problem="fields.name"
        >
          <input
            v-bind="field"
            v-model="form.name"
            :readonly="!can('media.write')"
            dir="auto"
            maxlength="120"
          >
        </PanelField>
        <PanelField
          v-if="item.kind === 'video'"
          v-slot="{ field }"
          :label="t('panel.media.poster')"
          :hint="t('panel.media.poster.hint')"
          :problem="fields.poster"
        >
          <PanelMediaInput
            v-model="form.poster"
            :field="field"
            kind="image"
          />
        </PanelField>
        <button
          v-if="can('media.write')"
          class="button"
          :disabled="busy"
        >
          {{ busy ? t('panel.saving') : t('panel.save') }}
        </button>
      </form>

      <section class="stack">
        <h3>{{ t('panel.media.used') }}</h3>
        <p v-if="!item.places.length">
          {{ t('panel.media.unused') }}
        </p>
        <ul v-else>
          <li
            v-for="place in item.places"
            :key="place.reference"
          >
            <NuxtLink :to="linkOf(place)">
              <bdi>{{ placeName(place) }}</bdi>
            </NuxtLink>
          </li>
        </ul>
        <template v-if="can('media.write')">
          <p
            v-if="item.places.length"
            class="muted"
          >
            {{ t('panel.media.delete.used') }}
          </p>
          <button
            v-else
            class="button button-quiet start"
            type="button"
            :disabled="busy"
            @click="remove"
          >
            <PanelIcon name="trash" />{{ t('panel.media.delete') }}
          </button>
        </template>
      </section>
    </template>
  </PanelDialog>
</template>

<style scoped>
.view { display: grid; place-items: center; block-size: min(45dvh, 24rem); border-radius: 12px; background: var(--color-surface-sunken); overflow: hidden; }
.view img, .view video { max-inline-size: 100%; block-size: 100%; object-fit: contain; }
.start { justify-self: start; }
</style>
