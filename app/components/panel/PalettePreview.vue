<script setup lang="ts">
import { generatePalette } from '#shared/theme/palette'
import type { PaletteInput } from '#shared/theme/palette'

/** What the chosen colors become in light and dark, before saving, and which of them were moved to stay readable. */
const props = defineProps<{ palette: PaletteInput }>()
const { t } = useLanguage()
const text = useFieldText()
const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

/** The last one that could be worked out stays while a color is being typed. */
const last = shallowRef(generatePalette({ brand: '#888888', accent: null, neutral: 'neutral', overrides: { light: {}, dark: {} } }))
const result = computed(() => {
  const { brand, accent, neutral, overrides } = props.palette
  const only = (colors: object) => Object.fromEntries(Object.entries(colors).filter(([, value]) => isColor(value)))
  if (!isColor(brand)) return last.value
  return generatePalette({ brand, accent: isColor(accent) ? accent : null, neutral, overrides: { light: only(overrides?.light ?? {}), dark: only(overrides?.dark ?? {}) } })
})
watch(result, value => void (last.value = value))

const modes = computed(() => (['light', 'dark'] as const).map(mode => ({
  mode,
  style: { colorScheme: mode, ...Object.fromEntries(Object.entries(result.value[mode]).map(([role, color]) => [`--color-${role}`, color])) },
})))
</script>

<template>
  <div class="stack">
    <div class="columns">
      <figure
        v-for="{ mode, style } in modes"
        :key="mode"
        class="sample"
        :style="style"
      >
        <figcaption>{{ t(`shop.mode.${mode}`) }}</figcaption>
        <strong>{{ t('panel.palette.title') }}</strong>
        <span class="quiet">{{ t('panel.palette.text') }} <span class="link">{{ t('panel.palette.link') }}</span></span>
        <span class="chips">
          <span class="fill">{{ t('panel.palette.button') }}</span>
          <span class="accent">{{ t('panel.palette.accent') }}</span>
          <span class="sale">{{ t('panel.palette.sale') }}</span>
        </span>
      </figure>
    </div>
    <div
      v-if="result.adjustments.length"
      class="note"
    >
      <p>{{ t('panel.theme.adjusted.intro') }}</p>
      <ul>
        <li
          v-for="change in result.adjustments"
          :key="`${change.mode} ${change.role}`"
        >
          {{ t(`shop.mode.${change.mode}`) }}:
          {{ text.option('role', change.role) }}
          <span
            class="dot"
            :style="{ background: change.requested }"
          /><bdi dir="ltr">{{ change.requested }}</bdi>
          <PanelIcon
            name="next"
            class="arrow"
          />
          <span
            class="dot"
            :style="{ background: change.used }"
          /><bdi dir="ltr">{{ change.used }}</bdi>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.sample { display: grid; gap: 0.5rem; margin: 0; padding: 1rem; border: 1px solid var(--color-border); border-radius: 14px; background: var(--color-surface); color: var(--color-text); }
figcaption { color: var(--color-text-muted); font-size: 0.875rem; }
.quiet { color: var(--color-text-muted); }
.link { color: var(--color-primary-text); text-decoration: underline; }
.chips { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.chips > span { padding: 0.25rem 0.75rem; border-radius: 8px; }
.fill { background: var(--color-primary); color: var(--color-on-primary); }
.accent { background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.sale { background: var(--color-sale); color: var(--color-on-sale); }
.dot { display: inline-block; inline-size: 0.875rem; block-size: 0.875rem; margin-inline: 0.25rem; border: 1px solid var(--color-border-control); border-radius: 50%; vertical-align: middle; }
.arrow { inline-size: 1rem; vertical-align: middle; }
</style>
