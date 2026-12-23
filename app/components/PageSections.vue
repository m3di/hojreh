<script setup lang="ts">
import type { SectionInstance } from '#shared/theme/schema'
import { sectionComponents } from '~/sections/components'

defineProps<{ sections: SectionInstance[] }>()
</script>

<template>
  <div class="sections">
    <section
      v-for="section in sections"
      :id="section.id"
      :key="section.id"
    >
      <component
        :is="sectionComponents[section.type]"
        :settings="section.settings"
      />
    </section>
  </div>
</template>

<style scoped>
.sections { display: grid; gap: calc(var(--space) * 2); }
</style>
