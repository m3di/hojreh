<script setup lang="ts">
import { listChanges, looksLast, VALUE_LIMIT, visiblePart } from '#shared/changes'
import type { Translated } from '#shared/translated'
import type { MessageKey } from '~/utils/messages'

/** What one or more operations changed, or would change, as a list of old and new values. */
const props = defineProps<{
  changes: { target: string, before?: unknown, after?: unknown }[]
  /** What references are called. */
  titles?: Record<string, Translated>
}>()
const { t, pick, money } = useLanguage()
const id = useId()

/** Parts that have a name in the panel. Everything else is shown by its path. */
const NAMES: Record<string, MessageKey> = {
  'theme.style.palette.brand': 'panel.theme.brand',
  'theme.style.mode': 'panel.theme.mode',
  'theme.variants.header.height': 'panel.theme.height',
  'theme.variants.header.menuButton': 'panel.theme.menuButton',
  'theme.variants.header.categories': 'panel.changes.headerCategories',
  'theme.variants.header.sticky': 'panel.changes.headerSticky',
}

function textOf(value: unknown, path: string): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number' && /(?:^|\.)(?:price|compareAtPrice)$/.test(path)) return money({ amount: value, currency: 'IRR' })
  return typeof value === 'string' ? value : JSON.stringify(value, null, 1)
}

const expanded = ref(new Set<number>())
// Another page of changes starts closed again.
watch(() => props.changes, () => expanded.value = new Set())

const groups = computed(() => props.changes.map(({ target, before, after }, index) => {
  const all = looksLast(listChanges(before, after)).map(({ path, before: old, after: next }) => ({
    path,
    values: [
      { side: 'before' as const, value: old, text: textOf(old, path) },
      { side: 'after' as const, value: next, text: textOf(next, path) },
    ],
  }))
  const open = expanded.value.has(index)
  return { target, title: props.titles?.[target], open, ...visiblePart(all, open) }
}))

const shown = (text: string, open: boolean) => open || text.length <= VALUE_LIMIT ? text : `${text.slice(0, VALUE_LIMIT)}…`
/** JSON reads from left to right, whatever language is in it. */
const direction = (value: unknown) => typeof value === 'object' && value !== null ? 'ltr' : 'auto'
</script>

<template>
  <div>
    <section
      v-for="(group, index) in groups"
      :key="index"
    >
      <h4 :id="`${id}-${index}`">
        <bdi>{{ group.target }}</bdi>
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
            <template v-if="NAMES[row.path]">
              {{ t(NAMES[row.path]!) }}
            </template>
            <bdi
              v-else
              dir="ltr"
            >{{ row.path || group.target }}</bdi>
          </dt>
          <dd
            v-for="{ side, value, text } in row.values"
            :key="side"
          >
            <span class="label">{{ t(side === 'before' ? 'panel.changes.before' : 'panel.changes.after') }}</span>
            <component
              :is="side === 'before' ? 'del' : 'ins'"
              :class="{ block: direction(value) === 'ltr' }"
            >
              <bdi :dir="direction(value)">{{ shown(text, group.open) }}</bdi>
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
.block bdi { display: block; }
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
