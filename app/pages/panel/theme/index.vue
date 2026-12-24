<script setup lang="ts">
import { generatePalette } from '#shared/theme/palette'
import type { PaletteInput } from '#shared/theme/palette'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
const can = useCan()
const text = useFieldText()
const { confirm } = useConfirm()
const { done } = useToast()
const { changed, putBack } = useDraft()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.theme.title') })

interface Preset { id: string, name: string, description: string, style?: { palette?: Partial<PaletteInput> } }

/** Ready-made looks. A release without them answers that there is no such operation, and the page leaves them out. */
const listPresets = () => operation('theme.list-presets' as never, {} as never)
  .then(result => (result as { presets: Preset[] }).presets, () => [])

const { data: compared } = await useDraftChanges()
const { data: presets } = await useAsyncData('panel-theme-presets', listPresets, { deep: false })

const colorsOf = ({ style }: Preset) => {
  const { light } = generatePalette({ brand: '#1a6b5c', accent: null, neutral: 'neutral', overrides: { light: {}, dark: {} }, ...style?.palette })
  return [light.primary, light['accent-soft'], light.surface]
}

const keepColors = ref(false)
const applyPreset = (preset: Preset) => act(async () => {
  const before = await operation('theme.get-draft', {})
  const after = await operation('theme.apply-preset' as never, { preset: preset.id, keepColors: keepColors.value, expectedRevision: before.revision } as never) as typeof before
  await changed()
  done('panel.theme.preset.applied', { name: text.option('preset', preset.id) }, () => putBack(before.theme, after))
})

async function discard() {
  const yes = await confirm({
    title: { key: 'panel.theme.discard.title' },
    lines: [{ key: 'panel.theme.discard.text', values: { count: compared.value?.count ?? 0 } }],
    confirm: 'panel.theme.discard.confirm',
    danger: true,
  })
  if (!yes) return
  await act(async () => {
    const before = await operation('theme.get-draft', {})
    const after = await operation('theme.discard-draft', { expectedRevision: before.revision })
    await changed()
    done('panel.theme.discarded', {}, () => putBack(before.theme, after))
  })
}
const PARTS = [
  { to: '/panel/theme/style', name: 'style' },
  { to: '/panel/theme/layout', name: 'layout' },
  { to: '/panel/theme/home', name: 'home' },
] as const
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.theme.title')"
      :text="t('panel.theme.intro')"
    />
    <PanelThemeTabs />
    <FormError :message="problem" />

    <section class="columns">
      <NuxtLink
        v-for="part in PARTS"
        :key="part.name"
        :to="part.to"
        class="card part"
      >
        <strong>{{ t(`panel.theme.${part.name}`) }}</strong>
        <span class="muted">{{ t(`panel.theme.${part.name}.text`) }}</span>
      </NuxtLink>
    </section>

    <section
      v-if="presets?.length && can('theme.write')"
      class="card"
    >
      <h2>{{ t('panel.theme.presets') }}</h2>
      <p class="muted">
        {{ t('panel.theme.presets.text') }}
      </p>
      <PanelToggle
        v-model="keepColors"
        :label="t('panel.theme.presets.keepColors')"
      />
      <ul class="presets">
        <li
          v-for="preset in presets"
          :key="preset.id"
          class="preset"
        >
          <span
            class="swatches"
            aria-hidden="true"
          ><span
            v-for="(color, index) in colorsOf(preset)"
            :key="index"
            :style="{ background: color }"
          /></span>
          <strong>{{ text.option('preset', preset.id) }}</strong>
          <span class="muted">{{ text.hint({ key: `preset.${preset.id}`, path: preset.id, description: preset.description }, 'preset') }}</span>
          <button
            class="button button-quiet"
            type="button"
            :disabled="busy"
            :aria-label="t('panel.theme.presets.use.name', { name: text.option('preset', preset.id) })"
            @click="applyPreset(preset)"
          >
            {{ t('panel.theme.presets.use') }}
          </button>
        </li>
      </ul>
    </section>

    <section
      v-if="compared?.count"
      class="card"
    >
      <h2>{{ t('panel.theme.changes') }}</h2>
      <PanelChangeList :changes="[{ target: 'theme/draft', before: compared.before, after: compared.after }]" />
      <button
        v-if="can('theme.write')"
        class="button button-quiet start"
        type="button"
        :disabled="busy"
        @click="discard"
      >
        <PanelIcon name="trash" />{{ t('panel.theme.discard') }}
      </button>
    </section>
  </div>
</template>

<style scoped>
.panel .part { gap: 0.25rem; color: inherit; text-decoration: none; }
.presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
.preset { display: grid; gap: 0.5rem; grid-template-rows: auto auto 1fr auto; padding: 0.75rem; border: 1px solid var(--color-border); border-radius: 12px; }
.swatches { display: flex; overflow: hidden; block-size: 40px; border: 1px solid var(--color-border); border-radius: 8px; }
.swatches > span { flex: 1; }
.start { justify-self: start; }
</style>
