<script setup lang="ts">
import type { PageSection } from '~~/server/operations/storefront/sections'
import { sectionComponents } from '~/sections/components'

/** `data` is what the server looked up for a section. It is null only in a preview, for one with nothing to show. */
defineProps<{ sections: PageSection[], page: string }>()
const { t } = useLanguage()
</script>

<template>
  <div class="sections">
    <section
      v-for="(section, index) in sections"
      :id="section.id"
      :key="section.id"
      :data-type="section.type"
    >
      <component
        :is="sectionComponents[section.type]"
        v-if="section.data"
        :settings="section.settings"
        :data="section.data"
        :first="index === 0"
      />
      <p
        v-else
        class="wrap empty"
      >
        {{ t('shop.preview.emptySection', { reference: `${page}/${section.id}` }) }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.sections { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--section-gap); }
.sections > section { min-inline-size: 0; }
.sections > section:not([data-type='hero']):first-child { padding-block-start: calc(var(--space) * 1.5); }
.empty { padding: 1rem; border: 2px dashed var(--color-border-control); border-radius: var(--radius); color: var(--color-text-muted); }
</style>
