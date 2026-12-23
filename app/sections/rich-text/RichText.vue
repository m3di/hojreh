<script setup lang="ts">
import type { z } from 'zod'
import type { richText } from './schema'

const props = defineProps<{ settings: z.output<typeof richText.settings> }>()
const { pick } = useLanguage()
const paragraphs = computed(() => pick(props.settings.body).split(/\n\s*\n/).filter(Boolean))
</script>

<template>
  <div
    class="rich-text"
    :data-align="settings.align"
  >
    <h2 v-if="pick(settings.heading)">
      {{ pick(settings.heading) }}
    </h2>
    <p
      v-for="(paragraph, index) in paragraphs"
      :key="index"
    >
      {{ paragraph }}
    </p>
  </div>
</template>

<style scoped>
.rich-text { max-inline-size: 65ch; }
.rich-text[data-align='center'] { margin-inline: auto; text-align: center; }
p { white-space: pre-line; }
</style>
