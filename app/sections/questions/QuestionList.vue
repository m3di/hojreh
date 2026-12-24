<script setup lang="ts">
import type { SectionProps } from '../props'

const props = defineProps<SectionProps<'questions'>>()
const { pick } = useLanguage()
const items = computed(() => props.settings.questions.map(({ title, body }) => ({ title: pick(title), body: pick(body) })))
</script>

<template>
  <div
    :class="{ band: settings.tone !== 'plain' }"
    :data-tone="settings.tone"
  >
    <div class="wrap">
      <SectionHeading :text="pick(settings.heading)" />
      <FoldList
        class="list"
        :items="items"
        :open-first="settings.openFirst"
      />
    </div>
  </div>
</template>

<style scoped>
.list { max-inline-size: 65ch; }
</style>
