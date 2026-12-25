<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { Translated } from '#shared/translated'
import type { Problem } from '~/utils/failure'

/** One text in several languages. Shows the language chosen for the form; `PanelContentLanguage` changes it. */
const model = defineModel<Translated>({ required: true })
const props = defineProps<{
  label: string
  hint?: string | null
  maxLength?: number
  multiline?: boolean
  optional?: boolean
  /** Problems of the whole form and the path of this field in it. */
  problems?: Record<string, Problem>
  path?: string
}>()
const { t } = useLanguage()
const { languages, current } = useContentLanguage()

const text = computed({
  get: () => model.value[current.value] ?? '',
  set: value => void (model.value = { ...model.value, [current.value]: value }),
})
/** What another language says, so that a translator does not have to switch back and forth. */
const other = computed(() => {
  const code = languages.value.find(code => code !== current.value && model.value[code])
  return code && !text.value ? { code, text: model.value[code]! } : null
})
const problem = computed(() => {
  const at = (path: string) => props.problems?.[path]
  const hidden = languages.value.find(code => code !== current.value && at(`${props.path}.${code}`))
  return at(`${props.path}.${current.value}`) ?? at(props.path ?? '') ?? (hidden ? at(`${props.path}.${hidden}`) : undefined)
})
const badLanguage = computed(() => languages.value.find(code => code !== current.value && props.problems?.[`${props.path}.${code}`]) as Language | undefined)
const isLong = computed(() => props.maxLength !== undefined && text.value.length > props.maxLength * 0.8)
</script>

<template>
  <PanelField
    v-slot="{ field }"
    :label="languages.length > 1 ? `${label} (${LANGUAGES[current].name})` : label"
    :hint="hint"
    :problem="problem"
    :optional="optional"
  >
    <component
      :is="multiline ? 'textarea' : 'input'"
      v-bind="field"
      :value="text"
      :lang="current"
      :dir="LANGUAGES[current].dir"
      @input="text = $event.target.value"
    />
    <small
      v-if="other"
      class="muted"
      :lang="other.code"
      :dir="LANGUAGES[other.code].dir"
    >{{ LANGUAGES[other.code].name }}: {{ other.text.slice(0, 160) }}</small>
    <small
      v-if="badLanguage"
      class="problem"
    >{{ t('panel.texts.problemIn', { language: LANGUAGES[badLanguage].name }) }}</small>
    <small
      v-if="isLong"
      class="muted"
    >{{ t('panel.texts.length', { count: text.length, limit: maxLength! }) }}</small>
  </PanelField>
</template>
