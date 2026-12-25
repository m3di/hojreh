<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { weightiestAnswer } from '~/forms/order'
import { visibleText } from '#shared/visible-text'

/** What happened to an order, the newest first, with a place to write notes. */
type Order = Serialized<OperationOutput<'orders.get'>>
const props = defineProps<{ order: Order }>()
const emit = defineEmits<{ changed: [] }>()
const { t, date } = useLanguage()
const { rials } = useOrderText()
const { actorName } = useActivityText()
const operation = useOperation()
const can = useCan()
const { busy, problem, act } = useAction()

const note = ref('')
useUnsaved(() => note.value.trim() !== '')
const add = () => act(async () => {
  await operation('orders.add-note', { order: props.order.number, note: note.value.trim() })
  note.value = ''
  emit('changed')
})

const eventText = ({ type }: Order['timeline'][number]) => {
  const key = `panel.orders.event.${type}`
  return hasMessage(key) ? t(key) : type
}
/** What is worth knowing beside the name of what happened. */
function detail({ data }: Order['timeline'][number]): string[] {
  const { amount, total, attention, resolution, answers } = data as { amount?: number, total?: number, attention?: string, resolution?: string, answers?: string[] }
  const words = (start: string, name: string | undefined) => {
    const key = `${start}.${name}`
    return name && hasMessage(key) ? [t(key)] : []
  }
  return [
    ...typeof amount === 'number' ? [rials(amount)] : [],
    ...typeof total === 'number' ? [rials(total)] : [],
    ...words('panel.option.attention', attention),
    ...words('panel.orders.resolve', resolution),
    ...words('panel.orders.answer', weightiestAnswer(answers ?? []) ?? undefined),
  ]
}
/** After an approval the agent wrote the note, and the person agreed to the change. */
function by({ by, data }: Order['timeline'][number]): string {
  const { askedBy } = data as { askedBy?: string }
  return askedBy ? t('panel.orders.asked', { agent: actorName(askedBy), person: actorName(by) }) : actorName(by)
}
const mayRead = computed(() => can('customers.read'))
</script>

<template>
  <section class="card">
    <h2>{{ t('panel.orders.timeline') }}</h2>
    <form
      v-if="can('orders.write')"
      class="stack"
      @submit.prevent="add"
    >
      <PanelField
        v-slot="{ field }"
        :label="t('panel.orders.note.new')"
        :hint="t('panel.orders.note.hint')"
      >
        <textarea
          v-bind="field"
          v-model="note"
          class="short"
          maxlength="1000"
        />
      </PanelField>
      <FormError :message="problem" />
      <button
        class="button button-quiet start"
        :disabled="busy || !note.trim()"
      >
        {{ busy ? t('panel.saving') : t('panel.orders.note.add') }}
      </button>
    </form>
    <ol class="list">
      <li
        v-for="(event, index) in order.timeline.toReversed()"
        :key="order.timeline.length - index"
        class="event"
      >
        <strong>{{ eventText(event) }}</strong>
        <span
          v-for="text in detail(event)"
          :key="text"
        > · {{ text }}</span>
        <p
          v-if="event.note"
          class="note"
        >
          <bdi v-if="mayRead">{{ visibleText(event.note) }}</bdi>
          <template v-else>
            {{ t('panel.orders.note.hidden') }}
          </template>
        </p>
        <small class="muted">{{ date(event.at, { time: true }) }} · <bdi>{{ by(event) }}</bdi></small>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.event { padding-block: 0.75rem; overflow-wrap: anywhere; }
.event small { display: block; }
.panel .event .note { margin-block: 0.25rem; white-space: pre-wrap; }
.panel .short { min-block-size: 4.5rem; }
.start { justify-self: start; }
</style>
