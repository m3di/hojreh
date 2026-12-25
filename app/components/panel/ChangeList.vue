<script setup lang="ts">
import { isChosenName } from '#shared/chosen-names'
import { listChanges, looksLast, VALUE_LIMIT, visiblePart } from '#shared/changes'
import { localizeDigits } from '#shared/digits'
import type { Translated } from '#shared/translated'
import { visibleText } from '#shared/visible-text'

/** What one or more operations changed, or would change, as a list of old and new values. */
const props = defineProps<{
  changes: { target: string, before?: unknown, after?: unknown }[]
  /** What references are called. */
  titles?: Record<string, Translated>
}>()
const { t, pick, money, date, language } = useLanguage()
const id = useId()

const { targetName } = useActivityText()
const { pathLabel, known, section } = useFieldText()

/** Fields that hold rials, wherever they stand. */
const MONEY = /(?:^|\.)(?:price|compareAtPrice|total|subtotal|amount|refunded|toRefund|minimum|freeOver|maximum)$/
const ISO = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/

function textOf(value: unknown, path: string): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number' && MONEY.test(path)) return money({ amount: value, currency: 'IRR' })
  if (typeof value === 'number') return new Intl.NumberFormat(language.value).format(value)
  if (typeof value === 'boolean') return t(value ? 'panel.yes' : 'panel.no')
  if (typeof value === 'string') {
    if (isChosenName(path.split('.'))) return visibleText(value)
    if (path.endsWith('At') && ISO.test(value)) return date(value, { time: true })
    const key = path.split('.').at(-1)!
    return key === 'type' ? section(value) : known(key, value) ?? visibleText(value)
  }
  return linesOf(value, path).join('\n') || '—'
}

/** A whole thing that was added or removed, one line for each value in it. Nothing in it is left out except what is empty. */
function linesOf(value: object, path: string): string[] {
  const isList = Array.isArray(value)
  if (isList && value.every(item => typeof item !== 'object')) return value.map(item => textOf(item, path))
  return Object.entries(value).flatMap(([key, item]) => {
    // Its own name, which the row starts with.
    if (key === 'id' && path.endsWith(`.${item}`)) return []
    const name = isList ? localizeDigits(String(Number(key) + 1), language.value) : pathLabel(`${path}.${key}`).split(' › ').at(-1)!
    if (typeof item !== 'object' || item === null) return item === null || item === '' ? [] : [`${name}: ${textOf(item, `${path}.${key}`)}`]
    return linesOf(item, `${path}.${key}`).map(line => `${name} › ${line}`)
  })
}

const expanded = ref(new Set<number>())
// Another page of changes starts closed again.
watch(() => props.changes, () => expanded.value = new Set())

const groups = computed(() => props.changes.map(({ target, before, after }, index) => {
  // The value of a discount code is money or a percentage. Only the code itself tells which.
  const isAmount = [before, after].some(item => (item as { kind?: string } | null | undefined)?.kind === 'amount')
  const valueText = (value: unknown, path: string) => isAmount && path === 'value' ? textOf(value, 'amount') : textOf(value, path)
  const all = looksLast(listChanges(before, after)).map(({ path, before: old, after: next }) => ({
    path,
    values: [
      { side: 'before' as const, value: old, text: valueText(old, path) },
      { side: 'after' as const, value: next, text: valueText(next, path) },
    ],
  }))
  const open = expanded.value.has(index)
  return { target, title: props.titles?.[target.split('/')[0]!], open, ...visiblePart(all, open) }
}))

const shown = (text: string, open: boolean) => open || text.length <= VALUE_LIMIT ? text : `${text.slice(0, VALUE_LIMIT)}…`
const isBlock = (value: unknown) => typeof value === 'object' && value !== null
</script>

<template>
  <div>
    <section
      v-for="(group, index) in groups"
      :key="index"
    >
      <h4 :id="`${id}-${index}`">
        <bdi>{{ targetName(group.target) }}</bdi>
        <template v-if="group.title">
          · <bdi>{{ pick(group.title) }}</bdi>
        </template>
      </h4>
      <p v-if="!group.rows.length">
        {{ t('panel.changes.none') }}
      </p>
      <div
        v-if="group.moreRows || group.longValues"
        class="hidden-part"
      >
        <p>
          <strong>{{ t('panel.changes.hidden') }}</strong>
          <template v-if="group.moreRows">
            {{ ' ' }}{{ t('panel.changes.hidden.rows', { count: group.moreRows }) }}
          </template>
          <template v-if="group.longValues">
            {{ ' ' }}{{ t('panel.changes.hidden.values', { count: group.longValues }) }}
          </template>
        </p>
        <button
          class="button button-quiet"
          type="button"
          :aria-describedby="`${id}-${index}`"
          @click="expanded.add(index)"
        >
          {{ t('panel.changes.showAll') }}
        </button>
      </div>
      <dl>
        <div
          v-for="row in group.rows"
          :key="row.path"
          class="change"
        >
          <dt>
            <bdi>{{ row.path ? visibleText(pathLabel(row.path)) : targetName(group.target) }}</bdi>
          </dt>
          <dd
            v-for="{ side, value, text } in row.values"
            :key="side"
          >
            <span class="label">{{ t(side === 'before' ? 'panel.changes.before' : 'panel.changes.after') }}</span>
            <component
              :is="side === 'before' ? 'del' : 'ins'"
              :class="{ block: isBlock(value) }"
            >
              <bdi dir="auto">{{ shown(text, group.open) }}</bdi>
            </component>
            <strong
              v-if="!group.open && text.length > VALUE_LIMIT"
              class="cut"
            >{{ t('panel.changes.cut', { count: text.length - VALUE_LIMIT }) }}</strong>
          </dd>
        </div>
      </dl>
      <p
        v-if="group.moreRows"
        class="cut"
      >
        {{ t('panel.changes.hidden.rows', { count: group.moreRows }) }}
      </p>
    </section>
  </div>
</template>

<style scoped>
h4 { margin-block: 0 0.25rem; font-weight: 600; overflow-wrap: anywhere; }
dl { margin: 0 0 var(--space); }
.change { padding-block: 0.5rem; border-block-end: 1px solid var(--color-border); }
dt { font-weight: 600; overflow-wrap: anywhere; }
dd { margin: 0; overflow-wrap: anywhere; }
del, ins { white-space: pre-wrap; }
del { color: var(--color-text-muted); }
ins { text-decoration: none; color: var(--color-success-text); }
.block { display: block; }
/* Each line takes the direction of its own text. */
.block bdi { display: block; unicode-bidi: plaintext; }
.label { margin-inline-end: 0.25rem; color: var(--color-text-muted); font-size: 0.875rem; }
.cut { color: var(--color-danger-text); }
.hidden-part {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem var(--space);
  margin-block: 0.5rem;
  padding: 0.5rem var(--space);
  border-radius: var(--radius);
  background: var(--color-danger-soft);
  color: var(--color-on-danger-soft);
}
.hidden-part p { margin: 0; }
</style>
