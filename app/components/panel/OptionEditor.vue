<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import { findByLabel, knownOptions, newKey, COMMON_OPTIONS } from '#shared/options'
import type { OptionChoice, OptionValue } from '#shared/options'
import type { Translated } from '#shared/translated'
import { addOption, addValue, removedVariants, removeOption, removeValue } from '~/forms/product'
import type { ProductForm, VariantForm } from '~/forms/product'
import type { Problem } from '~/utils/failure'

/** The choices a customer makes, such as color and size. Changing them adds and removes variants. */
const model = defineModel<Pick<ProductForm, 'options' | 'variants'>>({ required: true })
defineProps<{ problems: Record<string, Problem> }>()
const { t, pick } = useLanguage()
const { current } = useContentLanguage()
const { confirm } = useConfirm()
const operation = useOperation()

const { data: used } = useAsyncData('panel-options', () => operation('catalog.list-options', {}).catch(() => ({ options: [] })))
const known = computed(() => knownOptions((used.value?.options ?? []) as OptionChoice[]))
const unused = computed(() => known.value.filter(option => !model.value.options.some(({ key }) => key === option.key)))

const ownName = ref<string | null>(null)
/** Where a name was typed that is there already: the key of the option, or empty for the option itself. */
const repeated = ref<string | null>(null)
const repeatedProblem = (key: string) => repeated.value === key ? { key: 'panel.options.repeated' as const } : null
function addOwn() {
  const text = ownName.value?.trim()
  if (!text) return
  const found = findByLabel(known.value, text, option => option.name)
  const name: Translated = found?.name ?? { [current.value]: text }
  const key = found?.key ?? newKey(name, known.value.map(option => option.key))
  if (model.value.options.some(option => option.key === key)) return void (repeated.value = '')
  model.value = addOption(model.value, { key, name })
  ownName.value = null
}

const valuesOf = (option: OptionChoice) => (known.value.find(({ key }) => key === option.key)?.values ?? [])
  .filter(value => !option.values.some(({ key }) => key === value.key))
/** A few are enough to see what this is. All fifteen colors would fill a phone. */
const FEW = 5
const shownAll = ref<string[]>([])
const suggested = (option: OptionChoice) => shownAll.value.includes(option.key) ? valuesOf(option) : valuesOf(option).slice(0, FEW)
const typed = reactive<Record<string, string>>({})
const isColor = (option: OptionChoice) => option.key === 'color' || option.values.some(value => value.swatch)

function addTyped(option: OptionChoice) {
  const text = typed[option.key]?.trim()
  if (!text) return
  const found = findByLabel([...option.values, ...valuesOf(option)], text, value => value.label)
  const label: Translated = { [current.value]: text }
  if (found && option.values.some(({ key }) => key === found.key)) return void (repeated.value = option.key)
  const taken = [...option.values, ...valuesOf(option)].map(({ key }) => key)
  model.value = addValue(model.value, option.key, found ?? { key: newKey(label, taken), label, ...isColor(option) ? { swatch: '#888888' } : {} })
  typed[option.key] = ''
}

const changeValue = (option: OptionChoice, value: OptionValue, change: Partial<OptionValue>) => changeOption(option, {
  values: option.values.map(item => item === value ? { ...item, ...change } : item),
})
const changeOption = (option: OptionChoice, change: Partial<OptionChoice>) => void (model.value = {
  ...model.value, options: model.value.options.map(item => item === option ? { ...item, ...change } : item),
})

/** Saved variants have a stock history, so losing one is asked about. */
async function apply(next: { options: OptionChoice[], variants: VariantForm[] }) {
  const lost = removedVariants(model.value.variants, next.variants).length
  if (lost && !await confirm({
    title: { key: 'panel.options.lose.title', values: { count: lost } },
    lines: [{ key: 'panel.options.lose.text' }],
    confirm: 'panel.options.lose.confirm',
    danger: true,
  })) return
  model.value = next
}

/** These have their names in every language already. */
const COMMON = COMMON_OPTIONS.map(option => option.key)
</script>

<template>
  <div class="stack">
    <fieldset
      v-for="(option, index) in model.options"
      :key="option.key"
      class="option"
    >
      <legend class="field-label">
        {{ pick(option.name) || option.key }}
      </legend>
      <PanelTranslatedInput
        v-if="!COMMON.includes(option.key)"
        :model-value="option.name"
        :label="t('panel.options.name')"
        :max-length="80"
        :problems="problems"
        :path="`options.${index}.name`"
        @update:model-value="changeOption(option, { name: $event })"
      />
      <ul
        v-if="option.values.length"
        class="values"
      >
        <li
          v-for="(value, place) in option.values"
          :key="value.key"
          class="value"
        >
          <input
            v-if="isColor(option)"
            type="color"
            :value="value.swatch ?? '#888888'"
            :aria-label="t('panel.options.swatch', { name: pick(value.label) })"
            @input="changeValue(option, value, { swatch: ($event.target as HTMLInputElement).value })"
          >
          <div class="grow">
            <input
              :value="value.label[current] ?? ''"
              :lang="current"
              :dir="LANGUAGES[current].dir"
              :placeholder="pick(value.label)"
              :aria-label="t('panel.options.value.label', { language: LANGUAGES[current].name })"
              :aria-invalid="problems[`options.${index}.values.${place}.label`] ? true : undefined"
              maxlength="80"
              @input="changeValue(option, value, { label: { ...value.label, [current]: ($event.target as HTMLInputElement).value } })"
            >
            <FormError :message="problems[`options.${index}.values.${place}.label`] ?? null" />
          </div>
          <button
            class="button button-icon"
            type="button"
            :aria-label="t('panel.remove.name', { name: pick(value.label) })"
            @click="apply(removeValue(model, option.key, value.key))"
          >
            <PanelIcon name="close" />
          </button>
        </li>
      </ul>

      <div
        v-if="valuesOf(option).length"
        class="row"
      >
        <button
          v-for="value in suggested(option)"
          :key="value.key"
          type="button"
          class="suggestion"
          @click="model = addValue(model, option.key, value)"
        >
          <span
            v-if="value.swatch"
            class="swatch"
            :style="{ background: value.swatch }"
          />
          <PanelIcon
            v-else
            name="plus"
          />
          {{ pick(value.label) }}
        </button>
        <button
          v-if="suggested(option).length < valuesOf(option).length"
          type="button"
          class="button-link"
          @click="shownAll = [...shownAll, option.key]"
        >
          {{ t('panel.options.suggestions', { count: valuesOf(option).length - suggested(option).length }) }}
        </button>
      </div>
      <div class="row">
        <input
          v-model="typed[option.key]"
          class="grow"
          maxlength="80"
          :lang="current"
          :aria-label="t('panel.options.value.add')"
          :placeholder="t(isColor(option) ? 'panel.options.color.other' : 'panel.options.value.example')"
          @input="repeated = null"
          @keydown.enter.prevent="addTyped(option)"
        >
        <button
          class="button button-quiet"
          type="button"
          :disabled="!typed[option.key]?.trim()"
          @click="addTyped(option)"
        >
          {{ t('panel.add') }}
        </button>
      </div>
      <FormError :message="repeatedProblem(option.key)" />
      <button
        class="button-link"
        type="button"
        @click="apply(removeOption(model, option.key))"
      >
        {{ t('panel.options.remove', { name: pick(option.name) || option.key }) }}
      </button>
    </fieldset>

    <div
      v-if="model.options.length < 3"
      class="row"
    >
      <button
        v-for="option in unused"
        :key="option.key"
        class="button button-quiet"
        type="button"
        @click="model = addOption(model, option)"
      >
        <PanelIcon name="plus" />{{ pick(option.name) }}
      </button>
      <button
        v-if="ownName === null"
        class="button button-quiet"
        type="button"
        @click="ownName = ''"
      >
        <PanelIcon name="plus" />{{ t('panel.options.other') }}
      </button>
      <template v-else>
        <input
          v-model="ownName"
          class="grow"
          maxlength="80"
          :aria-label="t('panel.options.name')"
          :placeholder="t('panel.options.name.example')"
          @input="repeated = null"
          @keydown.enter.prevent="addOwn"
        >
        <button
          class="button"
          type="button"
          :disabled="!ownName.trim()"
          @click="addOwn"
        >
          {{ t('panel.add') }}
        </button>
      </template>
    </div>
    <FormError :message="repeatedProblem('')" />
  </div>
</template>

<style scoped>
.option { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 1rem; border: 1px solid var(--color-border); border-radius: 12px; }
legend { padding-inline: 0.375rem; }
.values { display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); margin: 0; padding: 0; list-style: none; }
.value { display: flex; align-items: start; gap: 0.5rem; }
input[type='color'] { flex: none; inline-size: 44px; block-size: 44px; padding: 3px; border: 1px solid var(--color-border-control); border-radius: 10px; background: var(--color-surface); cursor: pointer; }
.suggestion { display: inline-flex; align-items: center; gap: 0.5rem; min-block-size: 44px; padding-inline: 0.75rem; border: 1px dashed var(--color-border-control); border-radius: 999px; background: none; color: inherit; font: inherit; cursor: pointer; }
.swatch { inline-size: 1.25rem; block-size: 1.25rem; border: 1px solid var(--color-border-control); border-radius: 50%; }
.button-link { justify-self: start; }
</style>
