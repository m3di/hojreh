<script setup lang="ts">
import { parseDecimal, parseInteger } from '#shared/digits'

/**
 * A number typed with Persian, Arabic or Latin digits. The model is null when the field is empty and NaN when the text
 * is not a number, so that a typing mistake is never saved as "nothing".
 */
const model = defineModel<number | null>({ required: true })
const props = defineProps<{ decimals?: boolean }>()
const { language } = useLanguage()

const format = (value: number | null) => value === null || Number.isNaN(value)
  ? ''
  : new Intl.NumberFormat(language.value, { useGrouping: false, maximumFractionDigits: props.decimals ? 6 : 0 }).format(value)
const read = (text: string) => text.trim() ? (props.decimals ? parseDecimal(text) : parseInteger(text)) ?? Number.NaN : null

const text = ref(format(model.value))
watch([model, language], ([value]) => {
  if (!Object.is(read(text.value), value) || document.activeElement !== input.value) {
    if (!Number.isNaN(value)) text.value = format(value)
  }
})
const input = useTemplateRef<HTMLInputElement>('input')

function type(event: Event) {
  text.value = (event.target as HTMLInputElement).value
  model.value = read(text.value)
}
</script>

<template>
  <input
    ref="input"
    :value="text"
    :inputmode="decimals ? 'decimal' : 'numeric'"
    dir="ltr"
    autocomplete="off"
    @input="type"
  >
</template>
