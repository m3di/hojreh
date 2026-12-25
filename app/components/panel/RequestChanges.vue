<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { Translated } from '#shared/translated'
import { visibleText } from '#shared/visible-text'

/** What a waiting request would change: its summary first, then every change, a page at a time. */
interface Request {
  reference: string
  changes: { target: string, before?: unknown, after?: unknown }[]
  changeCount: number
  summary: { name: string, value: string | number, kind?: 'money' | 'percent' }[]
  titles: Record<string, Translated>
  notes: string[]
  variants: { ref: string, price: number, texts: { language: Language, was: string, becomes: string }[] }[]
  /** Null for somebody who may not see customers. */
  writtenByAgent: { field: string, text: string | null }[]
  requestedBy: string
}
const props = defineProps<{ request: Request }>()

const { t, money, language } = useLanguage()
const operation = useOperation()
const { busy, problem, act } = useAction()
const { pathLabel } = useFieldText()
const { actorName } = useActivityText()

const PAGE = 50
const page = ref(0)
const shown = shallowRef<Request>(props.request)
watch(() => props.request, (request) => {
  page.value = 0
  shown.value = request
})
const pages = computed(() => Math.ceil(props.request.changeCount / PAGE))

const open = (next: number) => act(async () => {
  const result = await operation('approvals.get', { reference: props.request.reference, from: next * PAGE, limit: PAGE })
  if (!('changes' in result)) return
  shown.value = result
  page.value = next
})

const factName = (name: string) => {
  const key = `panel.approvals.fact.${name}`
  return hasMessage(key) ? t(key) : name
}
const noteText = (name: string) => {
  const key = `panel.approvals.note.${name}`
  return hasMessage(key) ? t(key) : name
}
function factValue({ value, kind }: Request['summary'][number]): string {
  if (typeof value !== 'number') return value
  if (kind === 'money') return money({ amount: value, currency: 'IRR' })
  if (kind === 'percent') return new Intl.NumberFormat(language.value, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(value / 100)
  return new Intl.NumberFormat(language.value).format(value)
}
</script>

<template>
  <div>
    <p
      v-for="note in request.notes"
      :key="note"
      class="note note-warning"
    >
      {{ noteText(note) }}
    </p>
    <dl
      v-if="request.summary.length"
      class="summary"
    >
      <div
        v-for="fact in request.summary"
        :key="fact.name"
      >
        <dt>{{ factName(fact.name) }}</dt>
        <dd><bdi>{{ factValue(fact) }}</bdi></dd>
      </div>
    </dl>
    <dl
      v-if="request.variants.length"
      class="become"
    >
      <div
        v-for="variant in request.variants"
        :key="variant.ref"
      >
        <dt><bdi>{{ variant.ref }}</bdi> · <bdi>{{ money({ amount: variant.price, currency: 'IRR' }) }}</bdi></dt>
        <dd
          v-for="text in variant.texts"
          :key="text.language"
        >
          <span class="muted">{{ LANGUAGES[text.language].name }}:</span>
          {{ ' ' }}<del><bdi>{{ visibleText(text.was) }}</bdi></del>
          {{ ' ' }}{{ t('panel.approvals.becomes') }}
          {{ ' ' }}<ins><bdi>{{ visibleText(text.becomes) }}</bdi></ins>
        </dd>
      </div>
    </dl>
    <figure
      v-for="{ field, text } in request.writtenByAgent"
      :key="field"
      class="agent-text"
    >
      <figcaption>
        <strong>{{ pathLabel(field) }}</strong> · {{ t('panel.approvals.written', { who: actorName(request.requestedBy) }) }}
      </figcaption>
      <blockquote v-if="text !== null">
        <bdi dir="auto">{{ visibleText(text) }}</bdi>
      </blockquote>
      <p v-else>
        {{ t('panel.approvals.written.hidden') }}
      </p>
    </figure>
    <nav
      v-if="pages > 1"
      class="pages"
      :aria-label="t('panel.approvals.pages')"
    >
      <button
        class="button button-quiet"
        type="button"
        :disabled="busy || page === 0"
        @click="open(page - 1)"
      >
        {{ t('panel.approvals.pages.previous') }}
      </button>
      <label>
        {{ t('panel.approvals.pages.at', { count: request.changeCount }) }}
        <select
          :value="page"
          :disabled="busy"
          @change="open(Number(($event.target as HTMLSelectElement).value))"
        >
          <option
            v-for="number in pages"
            :key="number"
            :value="number - 1"
          >{{ t('panel.approvals.pages.range', { from: (number - 1) * PAGE + 1, to: Math.min(number * PAGE, request.changeCount) }) }}</option>
        </select>
      </label>
      <button
        class="button button-quiet"
        type="button"
        :disabled="busy || page === pages - 1"
        @click="open(page + 1)"
      >
        {{ t('panel.approvals.pages.next') }}
      </button>
    </nav>
    <FormError :message="problem" />
    <PanelChangeList
      :changes="shown.changes"
      :titles="shown.titles"
    />
  </div>
</template>

<style scoped>
.note { margin-block: 0 var(--space); }
.summary { display: flex; flex-wrap: wrap; gap: 0.5rem calc(var(--space) * 2); margin-block: 0 var(--space); padding: var(--space); border-radius: var(--radius); background: var(--color-surface-sunken); }
.summary dt { color: var(--color-text-muted); font-size: 0.875rem; }
.summary dd { margin: 0; font-weight: 600; }
.become { display: grid; gap: 0.5rem; margin-block: 0 var(--space); padding: var(--space); border: 1px solid var(--color-border-control); border-radius: var(--radius); }
.become dt { font-weight: 600; }
.become dd { margin: 0; overflow-wrap: anywhere; }
.become ins { text-decoration: none; font-weight: 600; }
.agent-text { margin: 0 0 var(--space); padding: var(--space); border: 1px dashed var(--color-border-control); border-radius: var(--radius); }
.agent-text p { margin: 0.5rem 0 0; }
blockquote { margin: 0.5rem 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
blockquote bdi { display: block; }
.pages { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem var(--space); margin-block-end: var(--space); }
select { min-block-size: 44px; padding-inline: 0.5rem; border: 1px solid var(--color-border-control); border-radius: var(--radius); background: var(--color-surface); color: inherit; font: inherit; }
</style>
