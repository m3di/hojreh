<script lang="ts">
</script>

<script setup lang="ts">
import type { Translated } from '#shared/translated'
import type { SectionForm } from '~/forms/fields'
import { moveItem, startValue } from '~/forms/values'
import type { Problem } from '~/utils/failure'

export interface SectionItem { id: string, type: string, hidden: boolean, settings: Record<string, unknown> }

/** The sections of a page inside its form: add, open and edit, move, hide and remove. Nothing is saved before the page is. */
const model = defineModel<SectionItem[]>({ required: true })
const props = defineProps<{ forms: SectionForm[], problems: Record<string, Problem>, canEdit: boolean }>()
const { t, pick } = useLanguage()
const text = useFieldText()
const adding = ref(false)
const open = ref<string[]>([])

const formOf = (type: string) => props.forms.find(item => item.type === type)
const flip = (id: string, isOpen: boolean) => void (open.value = isOpen ? [...new Set([...open.value, id])] : open.value.filter(item => item !== id))
// What is wrong must be in view, also in a closed section.
watch(() => props.problems, problems => model.value.forEach(({ id }, index) =>
  Object.keys(problems).some(path => path.startsWith(`sections.${index}.`)) && flip(id, true)), { flush: 'sync' })

function headingOf({ settings }: SectionItem): string {
  const found = Object.values(settings).find(value => typeof value === 'object' && value !== null && !Array.isArray(value) && ('fa' in value || 'en' in value))
  return found ? pick(found as Translated).slice(0, 80) : ''
}
function add(form: SectionForm) {
  let number = 1
  while (model.value.some(({ id }) => id === `${form.type}-${number}`)) number++
  const id = `${form.type}-${number}`
  model.value = [...model.value, { id, type: form.type, hidden: false, settings: startValue(form.settings) as Record<string, unknown> }]
  open.value = [...open.value, id]
  adding.value = false
}
const change = (index: number, values: Partial<SectionItem>) => void (model.value = model.value.with(index, { ...model.value[index]!, ...values }))
const { dragging, start, dropAt } = useDrag({ onDrop(key, target, place) {
  const ids = model.value.map(({ id }) => id)
  model.value = moveItem(model.value, ids.indexOf(key), dropIndex(ids, key, target, place))
} })
</script>

<template>
  <div class="stack">
    <p
      v-if="!model.length"
      class="card"
    >
      {{ t('panel.theme.section.none') }}
    </p>
    <ol
      class="sections"
      data-drag-list
    >
      <li
        v-for="(section, index) in model"
        :key="section.id"
        class="card"
        :data-drag-item="section.id"
        :data-drop="dropAt(section.id)"
        :data-dragging="dragging === section.id || undefined"
      >
        <div class="row">
          <PanelDragHandle
            v-if="canEdit"
            @pointerdown="start(section.id, $event)"
          />
          <span class="item-text">
            <strong>{{ text.section(section.type) }}</strong>
            {{ ' ' }}<span
              v-if="section.hidden"
              class="badge"
            >{{ t('panel.theme.section.isHidden') }}</span>
            <small><bdi>{{ headingOf(section) || t('panel.theme.section.noHeading') }}</bdi></small>
          </span>
          <span
            v-if="canEdit"
            class="actions"
          >
            <button
              class="button button-icon"
              type="button"
              :disabled="index === 0"
              :aria-label="t('panel.move.up', { name: text.section(section.type) })"
              @click="model = moveItem(model, index, index - 1)"
            >
              <PanelIcon name="up" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :disabled="index === model.length - 1"
              :aria-label="t('panel.move.down', { name: text.section(section.type) })"
              @click="model = moveItem(model, index, index + 1)"
            >
              <PanelIcon name="down" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :aria-label="t(section.hidden ? 'panel.theme.section.show' : 'panel.theme.section.hide', { name: text.section(section.type) })"
              @click="change(index, { hidden: !section.hidden })"
            >
              <PanelIcon :name="section.hidden ? 'hidden' : 'view'" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :aria-label="t('panel.remove.name', { name: text.section(section.type) })"
              @click="model = model.toSpliced(index, 1)"
            >
              <PanelIcon name="trash" />
            </button>
          </span>
        </div>
        <details
          v-if="formOf(section.type)"
          :open="open.includes(section.id)"
          @toggle="flip(section.id, ($event.target as HTMLDetailsElement).open)"
        >
          <summary>{{ t('panel.edit') }}</summary>
          <FormError :message="problems[`sections.${index}.settings`] ?? null" />
          <PanelSchemaForm
            v-if="open.includes(section.id)"
            :model-value="section.settings"
            :form="formOf(section.type)!.settings"
            :scope="`section.${section.type}`"
            :problems="problems"
            :path="`sections.${index}.settings`"
            @update:model-value="change(index, { settings: $event })"
          />
        </details>
      </li>
    </ol>
    <button
      v-if="canEdit"
      class="button button-quiet add"
      type="button"
      :disabled="model.length >= 40"
      @click="adding = true"
    >
      <PanelIcon name="plus" />{{ t('panel.theme.section.add') }}
    </button>
    <PanelSectionTypes
      v-model="adding"
      :forms="forms"
      @choose="add"
    />
  </div>
</template>

<style scoped>
.sections { display: grid; gap: 0.75rem; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
.sections:empty { display: none; }
.panel .item-text { flex: 1 1 10rem; }
.actions { display: flex; margin-inline-start: auto; }
.add { justify-self: start; }
</style>
