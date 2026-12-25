<script setup lang="ts">
import type { Translated } from '#shared/translated'
import { mediaKindFor } from '~/forms/fields'
import type { Field, GroupField } from '~/forms/fields'
import { moveItem, startCase, startValue } from '~/forms/values'
import type { Problem } from '~/utils/failure'

/** One field of a generated form, of any kind. Groups and lists hold more of them. */
const model = defineModel<unknown>({ required: true })
const props = defineProps<{ field: Field, scope: string, problems?: Record<string, Problem>, path: string, hide?: string[], bare?: boolean, /** Instead of its own label, for a value whose name was chosen from a list. */ name?: string, /** The values of its group. */ beside?: Record<string, unknown> }>()
const { t } = useLanguage()
const text = useFieldText()

const label = computed(() => props.name ?? text.label(props.field, props.scope))
const nameOfKey = (key: string) => props.field.kind === 'map' ? text.option(props.field.item.kind === 'color' ? 'role' : props.field.key, key) : key
const hint = computed(() => text.hint(props.field, props.scope))
const problem = computed(() => props.problems?.[props.path] ?? null)
const options = (values: string[]) => values.map(value => ({ value, label: text.option(props.field.key, value) }))
/** An empty value the server accepts for this field. */
const empty = computed(() => props.field.nullable ? null : '')

const asText = computed({ get: () => String(model.value ?? ''), set: value => void (model.value = value === '' && props.field.nullable ? null : value) })
const asFlag = computed({ get: () => model.value === true, set: value => void (model.value = value) })
const asNumber = computed({ get: () => (model.value ?? null) as number | null, set: value => void (model.value = value === null && !props.field.nullable ? undefined : value) })
const asReference = computed({ get: () => (model.value ?? null) as string | null, set: value => void (model.value = value) })
const asTexts = computed({ get: () => (model.value ?? {}) as Translated, set: value => void (model.value = value) })
const asObject = computed({ get: () => (model.value ?? {}) as Record<string, unknown>, set: value => void (model.value = value) })
const list = computed({ get: () => (model.value ?? []) as unknown[], set: value => void (model.value = value) })

const chosenCase = computed<GroupField>(() => {
  const { field } = props
  const fields = field.kind === 'variant' ? field.cases.find(item => item.value === asObject.value[field.property])?.fields ?? [] : []
  return { ...field, kind: 'group', fields }
})
const cases = computed(() => {
  const { field } = props
  return field.kind === 'variant' ? field.cases.map(({ value }) => ({ value, label: text.option(field.property, value) })) : []
})
function changeCase(value: string) {
  if (props.field.kind === 'variant') model.value = startCase(props.field, value)
}
const itemKeys = computed(() => list.value.map((_, index) => String(index)))
const { dragging, start, dropAt } = useDrag({ onDrop: (key, target, place) =>
  void (list.value = moveItem(list.value, Number(key), dropIndex(itemKeys.value, key, target, place))) })

function addItem() {
  if (props.field.kind === 'list') list.value = [...list.value, startValue(props.field.item)]
}
const setItem = (index: number, value: unknown) => void (list.value = list.value.with(index, value))
const flip = (value: string, on: boolean) => void (list.value = on ? [...list.value, value] : list.value.filter(item => item !== value))
const hasKey = (key: string) => key in asObject.value
function setKey(key: string, value: unknown) {
  const { [key]: _old, ...rest } = asObject.value
  asObject.value = value === undefined ? rest : { ...rest, [key]: value }
}
</script>

<template>
  <PanelTranslatedInput
    v-if="field.kind === 'translated'"
    v-model="asTexts"
    :label="label"
    :hint="hint"
    :max-length="field.maxLength"
    :multiline="field.multiline"
    :problems="problems"
    :path="path"
  />

  <div v-else-if="field.kind === 'toggle'">
    <PanelToggle
      v-model="asFlag"
      :label="label"
      :hint="hint"
    />
    <FormError :message="problem" />
  </div>

  <div v-else-if="field.kind === 'choice'">
    <PanelChoice
      v-model="asText"
      :label="label"
      :hint="hint"
      :options="field.nullable ? [{ value: '', label: t('panel.none') }, ...options(field.options)] : options(field.options)"
    />
    <FormError :message="problem" />
  </div>

  <fieldset
    v-else-if="field.kind === 'choices'"
    class="group"
  >
    <legend class="field-label">
      {{ label }}
    </legend>
    <label
      v-for="option in options(field.options)"
      :key="option.value"
      class="check"
    >
      <input
        type="checkbox"
        :checked="list.includes(option.value)"
        @change="flip(option.value, ($event.target as HTMLInputElement).checked)"
      >
      {{ option.label }}
    </label>
    <FormError :message="problem" />
  </fieldset>

  <fieldset
    v-else-if="field.kind === 'group' || field.kind === 'variant'"
    class="group"
    :class="{ bare }"
  >
    <legend
      v-if="!bare"
      class="field-label"
    >
      {{ label }}
    </legend>
    <small
      v-if="hint && !bare"
      class="muted"
    >{{ hint }}</small>
    <FormError :message="problem" />
    <button
      v-if="field.nullable && model === null"
      class="button button-quiet"
      type="button"
      @click="model = startValue({ ...field, nullable: false })"
    >
      {{ t('panel.add') }}
    </button>
    <template v-else>
      <PanelSchemaForm
        v-if="field.kind === 'group'"
        v-model="asObject"
        :form="field"
        :scope="scope"
        :problems="problems"
        :path="path"
        :hide="hide"
      />
      <template v-else>
        <PanelChoice
          :model-value="String(asObject[field.property])"
          :label="text.label({ key: field.property, path: `${field.path}.${field.property}` }, scope)"
          :options="cases"
          @update:model-value="changeCase"
        />
        <PanelSchemaForm
          v-model="asObject"
          :form="chosenCase"
          :scope="scope"
          :problems="problems"
          :path="path"
          :hide="hide"
        />
      </template>
      <button
        v-if="field.nullable"
        class="button button-quiet"
        type="button"
        @click="model = null"
      >
        {{ t('panel.remove') }}
      </button>
    </template>
  </fieldset>

  <fieldset
    v-else-if="field.kind === 'list'"
    class="group"
  >
    <legend class="field-label">
      {{ label }}
    </legend>
    <small
      v-if="hint"
      class="muted"
    >{{ hint }}</small>
    <ol
      class="items"
      data-drag-list
    >
      <li
        v-for="(item, index) in list"
        :key="index"
        :data-drag-item="String(index)"
        :data-drop="dropAt(String(index))"
        :data-dragging="dragging === String(index) || undefined"
      >
        <div class="row">
          <PanelDragHandle @pointerdown="start(String(index), $event)" />
          <strong class="grow">{{ t('panel.item.number', { number: index + 1 }) }}</strong>
          <button
            class="button button-icon"
            type="button"
            :disabled="index === 0"
            :aria-label="t('panel.move.up', { name: t('panel.item.number', { number: index + 1 }) })"
            @click="list = moveItem(list, index, index - 1)"
          >
            <PanelIcon name="up" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :disabled="index === list.length - 1"
            :aria-label="t('panel.move.down', { name: t('panel.item.number', { number: index + 1 }) })"
            @click="list = moveItem(list, index, index + 1)"
          >
            <PanelIcon name="down" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :aria-label="t('panel.remove.name', { name: t('panel.item.number', { number: index + 1 }) })"
            @click="list = list.toSpliced(index, 1)"
          >
            <PanelIcon name="trash" />
          </button>
        </div>
        <PanelSchemaField
          bare
          :model-value="item"
          :field="field.item"
          :scope="scope"
          :problems="problems"
          :path="`${path}.${index}`"
          :hide="hide"
          @update:model-value="setItem(index, $event)"
        />
      </li>
    </ol>
    <FormError :message="problem" />
    <button
      class="button button-quiet"
      type="button"
      :disabled="field.max !== undefined && list.length >= field.max"
      @click="addItem"
    >
      <PanelIcon name="plus" />{{ t('panel.add') }}
    </button>
  </fieldset>

  <details v-else-if="field.kind === 'map'">
    <summary>{{ label }}</summary>
    <small
      v-if="hint"
      class="muted"
    >{{ hint }}</small>
    <div
      v-for="key in field.keys"
      :key="key"
      class="row"
    >
      <label class="check grow">
        <input
          type="checkbox"
          :checked="hasKey(key)"
          @change="setKey(key, hasKey(key) ? undefined : startValue(field.item) || '#888888')"
        >
        {{ nameOfKey(key) }}
      </label>
      <PanelSchemaField
        v-if="hasKey(key)"
        bare
        :model-value="asObject[key]"
        :field="{ ...field.item, key }"
        :name="nameOfKey(key)"
        :scope="scope"
        :problems="problems"
        :path="`${path}.${key}`"
        @update:model-value="setKey(key, $event)"
      />
    </div>
  </details>

  <PanelField
    v-else-if="field.kind !== 'fixed'"
    v-slot="{ field: bind }"
    :class="{ bare }"
    :label="label"
    :hint="field.kind === 'unknown' ? t('panel.form.unknown') : hint"
    :problem="problem"
  >
    <PanelMoneyInput
      v-if="field.kind === 'number' && field.money"
      v-model="asNumber"
      v-bind="bind"
    />
    <PanelNumberInput
      v-else-if="field.kind === 'number'"
      v-model="asNumber"
      v-bind="bind"
      :decimals="!field.integer"
    />
    <PanelColorInput
      v-else-if="field.kind === 'color'"
      v-model="asReference"
      :field="bind"
    />
    <PanelMediaInput
      v-else-if="field.kind === 'reference' && field.to === 'M'"
      v-model="asReference"
      :field="bind"
      :kind="mediaKindFor(field.key)"
      :empty="empty"
    />
    <PanelProductInput
      v-else-if="field.kind === 'reference' && field.to === 'P'"
      v-model="asReference"
      :field="bind"
      :empty="empty"
    />
    <PanelCategoryInput
      v-else-if="field.kind === 'reference' && field.to === 'C'"
      v-model="asReference"
      :field="bind"
      :empty="empty"
    />
    <PanelLinkInput
      v-else-if="field.kind === 'text' && field.link"
      v-model="asText"
      :field="bind"
      :optional="field.nullable"
    />
    <PanelProductOption
      v-else-if="field.kind === 'text' && field.optionOf"
      v-model="asReference"
      :field="bind"
      :product="String(beside?.[field.optionOf] ?? '')"
    />
    <textarea
      v-else-if="field.kind === 'text' && field.multiline"
      v-bind="bind"
      v-model="asText"
    />
    <input
      v-else-if="field.kind === 'text' || field.kind === 'reference'"
      v-bind="bind"
      v-model="asText"
      :dir="field.kind === 'reference' || field.pattern || field.format ? 'ltr' : 'auto'"
      autocomplete="off"
    >
    <button
      v-if="field.kind === 'color' && field.nullable && model !== null"
      class="button-link"
      type="button"
      @click="model = null"
    >
      {{ t('panel.color.none') }}
    </button>
  </PanelField>
</template>

<style scoped>
.group { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 1rem; border: 1px solid var(--color-border); border-radius: 12px; }
.group > legend { padding-inline: 0.375rem; }
.group.bare { padding: 0; border: 0; }
.group > .button { justify-self: start; }
.items { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
.items > li { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); padding: 0.5rem 0.75rem 0.75rem; border-radius: 10px; background: var(--color-surface-sunken); }
.items:empty { display: none; }
.button-link { justify-self: start; }
</style>
