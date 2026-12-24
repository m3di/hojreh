<script setup lang="ts" generic="Texts extends { slug: Translated, seoTitle: Translated, seoDescription: Translated }">
import type { Translated } from '#shared/translated'
import type { Problem } from '~/utils/failure'

/** Address and texts for search engines, closed at first: they are made from the other texts when left empty. */
const model = defineModel<Texts>({ required: true })
defineProps<{ problems: Record<string, Problem> }>()
const { t } = useLanguage()
const set = (name: 'slug' | 'seoTitle' | 'seoDescription', value: Translated) => void (model.value = { ...model.value, [name]: value })
</script>

<template>
  <details :open="Object.keys(problems).some(path => /^(?:slug|seo)/.test(path)) || undefined">
    <summary>{{ t('panel.seo.title') }}</summary>
    <div class="stack">
      <p class="muted">
        {{ t('panel.seo.text') }}
      </p>
      <PanelTranslatedInput
        :model-value="model.slug"
        optional
        :label="t('panel.field.slug')"
        :hint="t('panel.hint.slug')"
        :max-length="200"
        :problems="problems"
        path="slug"
        @update:model-value="set('slug', $event)"
      />
      <PanelTranslatedInput
        :model-value="model.seoTitle"
        optional
        :label="t('panel.field.seoTitle')"
        :max-length="120"
        :problems="problems"
        path="seoTitle"
        @update:model-value="set('seoTitle', $event)"
      />
      <PanelTranslatedInput
        :model-value="model.seoDescription"
        optional
        multiline
        :label="t('panel.field.seoDescription')"
        :max-length="320"
        :problems="problems"
        path="seoDescription"
        @update:model-value="set('seoDescription', $event)"
      />
    </div>
  </details>
</template>
