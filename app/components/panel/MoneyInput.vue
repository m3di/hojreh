<script setup lang="ts">
import { moneyInputText, moneyUnitName, parseMoney } from '#shared/money'

/**
 * An amount in the unit the shop shows. The model is in rial: null when empty, NaN when the text is not a whole amount,
 * so that a typing mistake is never saved as "no price".
 */
defineOptions({ inheritAttrs: false })
const model = defineModel<number | null>({ required: true })
const { language } = useLanguage()
const shop = useShop()
const unit = computed(() => shop.value.settings.currency.display)

const format = (value: number | null) => value === null || Number.isNaN(value) ? '' : moneyInputText(value, { language: language.value, unit: unit.value })
const text = ref(format(model.value))
const input = useTemplateRef<HTMLInputElement>('input')

function type(event: Event) {
  text.value = (event.target as HTMLInputElement).value
  model.value = text.value.trim() ? parseMoney(text.value, unit.value)?.amount ?? Number.NaN : null
}
/** Shows the separators once typing is over. Not during it, or the cursor would jump. */
const tidy = () => { if (!Number.isNaN(model.value)) text.value = format(model.value) }
watch([model, language], () => { if (document.activeElement !== input.value) tidy() })
</script>

<template>
  <span class="money">
    <input
      ref="input"
      :value="text"
      inputmode="numeric"
      dir="ltr"
      autocomplete="off"
      v-bind="$attrs"
      @input="type"
      @blur="tidy"
    >
    <span class="unit">{{ moneyUnitName(unit, language) }}</span>
  </span>
</template>

<style scoped>
.money { display: flex; align-items: center; gap: 0.5rem; }
.unit { flex: none; color: var(--color-text-muted); }
</style>
