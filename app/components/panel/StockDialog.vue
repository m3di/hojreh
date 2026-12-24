<script setup lang="ts">
import type { OperationInput } from '~~/server/operations'

/** Changes the stock of one variant: by adding or taking with a reason, or to what was counted. Also shows its history. */
const open = defineModel<boolean>({ required: true })
const props = defineProps<{ variant: string, name: string, stock: number, /** Of the stock, what is kept for unfinished orders. */ held: number }>()
const emit = defineEmits<{ changed: [variant: string, stock: number] }>()
const { t, date, language } = useLanguage()
const operation = useOperation()
const can = useCan()
const { done } = useToast()
const { busy, problem, act } = useAction()

type Reason = OperationInput<'catalog.adjust-stock'>['reason']
const WAYS = ['add', 'take', 'count'] as const
/** Which reasons make sense for which way. */
const REASONS = {
  add: ['received', 'returned', 'correction'],
  take: ['sold-elsewhere', 'damaged', 'lost', 'correction'],
} as const satisfies Record<string, readonly Reason[]>

const way = ref<typeof WAYS[number]>('add')
const amount = ref<number | null>(null)
const reason = ref<Reason>('received')
const note = ref('')
watch(way, (value) => { if (value !== 'count') reason.value = REASONS[value][0] })
watch(open, () => {
  amount.value = null
  // The same number again is then meant as another delivery.
  operation.forget()
})

const isCount = (value: number | null): value is number => value !== null && Number.isInteger(value) && value >= (way.value === 'count' ? 0 : 1)
const after = computed(() => !isCount(amount.value)
  ? null
  : way.value === 'count' ? amount.value : props.stock + (way.value === 'add' ? amount.value : -amount.value))
/** What is kept for orders can be counted, but not taken away: an order has to give it up first. */
const isBelowHeld = computed(() => after.value !== null && after.value < props.stock && after.value < props.held)

function finish(result: { variants: { variant: string, stock: number }[] }, undo?: () => Promise<unknown>) {
  const [saved] = result.variants
  if (saved) emit('changed', saved.variant, saved.stock)
  done('panel.stock.saved', { name: props.name, stock: saved?.stock ?? 0 }, undo)
}

type Saved = { variants: { variant: string, stock: number }[] }
/** When an earlier attempt turns out to be saved, the dialog shows the stock it left, and this one waits for another look. */
function showSaved(error: unknown): never {
  savedBefore<Saved>(error)?.variants.forEach(item => emit('changed', item.variant, item.stock))
  throw error
}

// The page may have been open for long, or the answer to an earlier change got lost: start from what is there now.
let isTouched = false
onMounted(async () => {
  const { movements: [latest] } = await readHistory(undefined, 1).catch(() => ({ movements: [] }))
  if (latest && !isTouched) emit('changed', props.variant, latest.stockAfter)
})

const save = () => act(async () => {
  isTouched = true
  const { variant } = props
  const count = amount.value
  if (!isCount(count)) return
  const comment = note.value.trim() || undefined
  if (way.value === 'count') {
    const expected = props.stock
    try {
      const result = await operation('catalog.count-stock', { items: [{ variant, expected, counted: count }], note: comment })
      finish(result, count === expected ? undefined : () => reverse(expected - count))
    }
    catch (error) {
      // The number on the page was old. The new one goes on it, for counting again.
      const { details } = apiFailure(error)
      if (details?.reason === 'stock_changed') emit('changed', variant, Number(details.stock))
      return showSaved(error)
    }
  }
  else {
    const change = way.value === 'add' ? count : -count
    const result = await operation('catalog.adjust-stock', { items: [{ variant, change }], reason: reason.value, note: comment }).catch(showSaved)
    finish(result, () => reverse(-change))
  }
  note.value = ''
  open.value = false
})

/** Undoing is a movement too: the history shows both. */
async function reverse(change: number) {
  finish(await operation('catalog.adjust-stock', { items: [{ variant: props.variant, change }], reason: 'correction', note: t('panel.stock.undone') }))
}

const history = shallowRef<Awaited<ReturnType<typeof readHistory>>['movements']>([])
const next = ref<number | null>(null)
const { busy: reading, problem: historyProblem, act: actHistory } = useAction()
const readHistory = (before?: number, limit = 20) => operation('catalog.list-stock-movements', { variant: props.variant, before, limit })
const showHistory = (more = false) => actHistory(async () => {
  const page = await readHistory(more ? next.value ?? undefined : undefined)
  history.value = more ? [...history.value, ...page.movements] : page.movements
  next.value = page.next
})
const signed = (value: number) => new Intl.NumberFormat(language.value, { signDisplay: 'exceptZero' }).format(value)
const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
</script>

<template>
  <PanelDialog
    v-model="open"
    :title="t('panel.stock.dialog', { name })"
  >
    <PanelStockState
      :stock="stock"
      :held="held"
    />
    <p
      v-if="held"
      class="muted"
    >
      {{ t('panel.stock.held.text') }}
    </p>
    <form
      v-if="can('catalog.write')"
      class="stack"
      @submit.prevent="save"
    >
      <PanelChoice
        v-model="way"
        :label="t('panel.stock.way')"
        :options="WAYS.map(value => ({ value, label: t(`panel.stock.way.${value}`) }))"
      />
      <PanelField
        v-slot="{ field }"
        :label="t(way === 'count' ? 'panel.stock.counted' : 'panel.stock.amount')"
        :problem="problem"
      >
        <PanelNumberInput
          v-model="amount"
          v-bind="field"
        />
      </PanelField>
      <PanelField
        v-if="way !== 'count'"
        v-slot="{ field }"
        :label="t('panel.stock.reason')"
      >
        <select
          v-bind="field"
          v-model="reason"
        >
          <option
            v-for="value in REASONS[way]"
            :key="value"
            :value="value"
          >
            {{ t(`panel.stock.reason.${value}`) }}
          </option>
        </select>
      </PanelField>
      <PanelField
        v-slot="{ field }"
        optional
        :label="t('panel.stock.note')"
        :hint="t('panel.stock.note.hint')"
      >
        <input
          v-bind="field"
          v-model="note"
          maxlength="300"
        >
      </PanelField>
      <p
        role="status"
        class="result"
      >
        {{ after === null ? '' : after < 0 ? t('panel.stock.tooFew') : isBelowHeld ? t('panel.stock.belowHeld', { count: held }) : t('panel.stock.after', { count: after }) }}
      </p>
      <button
        class="button"
        :disabled="busy || after === null || after < 0 || isBelowHeld"
      >
        {{ busy ? t('panel.saving') : t('panel.save') }}
      </button>
    </form>

    <details @toggle="($event.target as HTMLDetailsElement).open && showHistory()">
      <summary>{{ t('panel.stock.history') }}</summary>
      <FormError :message="historyProblem" />
      <p
        v-if="!reading && !history.length"
        class="muted"
      >
        {{ t('panel.stock.history.none') }}
      </p>
      <ul class="list">
        <li
          v-for="(movement, index) in history"
          :key="index"
          class="item"
        >
          <strong
            class="change"
            dir="ltr"
          >{{ signed(movement.change) }}</strong>
          <span class="item-text">
            {{ t(`panel.stock.reason.${movement.reason}` as 'panel.stock.reason.initial') }}
            <template v-if="movement.note"> · <bdi>{{ movement.note }}</bdi></template>
            <small>{{ date(movement.at, { time: true }) }} · <bdi>{{ movement.by }}</bdi></small>
          </span>
          <span class="muted">{{ t('panel.stock.history.after', { count: number(movement.stockAfter) }) }}</span>
        </li>
      </ul>
      <button
        v-if="next"
        class="button button-quiet"
        type="button"
        :disabled="reading"
        @click="showHistory(true)"
      >
        {{ t('panel.more') }}
      </button>
    </details>
  </PanelDialog>
</template>

<style scoped>
.result { min-block-size: 1.6em; font-weight: 600; }
.change { min-inline-size: 3.5ch; }
</style>
