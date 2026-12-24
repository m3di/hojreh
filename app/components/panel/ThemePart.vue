<script setup lang="ts">
import type { PaletteInput } from '#shared/theme/palette'
import type { GroupField } from '~/forms/fields'
import type { DraftTheme } from '~/composables/useDraft'

/** The generated form over the style or the variants of the draft. */
const props = defineProps<{ part: 'style' | 'variants', start: { theme: DraftTheme, revision: number }, form: GroupField }>()
const can = useCan()
const { form: doc, dirty, busy, problem, problems, clash, submit, discard } = useThemePart(props.part, props.start, props.form)

/** Colors first, with what they become beside them. */
const groups = computed(() => {
  const palette = props.form.fields.filter(field => field.key === 'palette')
  return [palette, props.form.fields.filter(field => field.key !== 'palette')].filter(list => list.length)
    .map(fields => ({ ...props.form, fields }))
})
const texts = computed(() => props.form.fields.filter(field => field.kind === 'translated').map(field => doc.value[field.key] as Record<string, string>))
</script>

<template>
  <form
    class="stack-wide"
    novalidate
    @submit.prevent="submit"
  >
    <PanelConflict :clash="clash" />
    <PanelContentLanguage
      v-if="texts.length"
      :texts="texts"
    />
    <FormError :message="problems[part] ?? null" />
    <section
      v-for="group in groups"
      :key="group.fields[0]!.key"
      class="card"
    >
      <PanelPalettePreview
        v-if="group.fields[0]!.key === 'palette'"
        :palette="(doc.palette as PaletteInput)"
      />
      <PanelSchemaForm
        v-model="doc"
        :form="group"
        :scope="part"
        :problems="problems"
        :path="part"
      />
    </section>
    <PanelSaveBar
      v-if="can('theme.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      @discard="discard"
    />
  </form>
</template>
