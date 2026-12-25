<script setup lang="ts">
import { ALERT_KINDS } from '#shared/alerts'
import type { AlertKind } from '#shared/alerts'
import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'

/** One chat that gets the shop's messages. Each switch is saved at once. */
const props = defineProps<{ recipient: Serialized<OperationOutput<'alerts.list'>>['recipients'][number], canTest: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const { t, date } = useLanguage()
const operation = useOperation()
const can = useCan()
const { done, failed } = useToast()
const { confirm } = useConfirm()
const { busy, act } = useAction()
const name = computed(() => props.recipient.name || t('panel.alerts.nameless'))
/** Draws the switches again as they were, after a change that was not saved. */
const drawn = ref(0)

const change = (work: () => Promise<unknown>) => act(async () => {
  try {
    await work()
  }
  catch (error) {
    failed(error)
    drawn.value++
  }
  emit('changed')
})
const setKind = (kind: AlertKind, on: boolean) => change(() => operation('alerts.switch', { recipient: props.recipient.id, kinds: { [kind]: on } }))
const update = (patch: { language?: Language, details?: boolean }) => change(() => operation('alerts.update-recipient', { recipient: props.recipient.id, ...patch }))

async function setDetails(details: boolean) {
  const isSure = !details || await confirm({
    title: { key: 'panel.alerts.details.title', values: { name: name.value } }, lines: [{ key: 'panel.alerts.details.text' }], confirm: 'panel.alerts.details.confirm',
  })
  if (isSure) await update({ details })
  else drawn.value++
}

const problem = ref<OperationOutput<'alerts.send-test'>['problem']>(null)
const test = () => change(async () => {
  problem.value = null
  problem.value = (await operation('alerts.send-test', { recipient: props.recipient.id })).problem
  if (!problem.value) done('panel.alerts.tested', { name: name.value })
})

async function remove() {
  if (!await confirm({
    title: { key: 'panel.alerts.remove.title', values: { name: name.value } }, lines: [{ key: 'panel.alerts.remove.text' }], confirm: 'panel.alerts.remove', danger: true,
  })) return
  await change(async () => {
    await operation('alerts.remove-recipient', { recipient: props.recipient.id })
    done('panel.alerts.removed', { name: name.value })
  })
}
</script>

<template>
  <article class="card">
    <div>
      <h3 class="row">
        <bdi>{{ name }}</bdi>
        <span class="badge">{{ t(`panel.alerts.target.${recipient.target}`) }}</span>
        <span
          v-if="!recipient.reachable"
          class="badge badge-bad"
        >{{ t(recipient.refusing ? 'panel.alerts.refusing' : 'panel.alerts.unreachable') }}</span>
      </h3>
      <small class="muted">{{ t('panel.alerts.since', { date: date(recipient.connectedAt) }) }}</small>
    </div>
    <p
      v-if="!recipient.reachable"
      class="note"
    >
      {{ t(recipient.refusing ? 'panel.alerts.refusing.text' : `panel.alerts.unreachable.${recipient.target}`) }}
    </p>
    <fieldset
      :key="drawn"
      :disabled="busy || !can('alerts.write')"
    >
      <legend>{{ t('panel.alerts.kinds') }}</legend>
      <PanelToggle
        v-for="kind in ALERT_KINDS"
        :key="kind"
        :model-value="recipient.kinds.includes(kind)"
        :label="t(`panel.alerts.kind.${kind}`)"
        :hint="t(`panel.alerts.kind.${kind}.text`)"
        @update:model-value="setKind(kind, $event)"
      />
    </fieldset>
    <fieldset
      :key="`content-${drawn}`"
      :disabled="busy || !can('alerts.write')"
    >
      <legend>{{ t('panel.alerts.content') }}</legend>
      <PanelToggle
        :model-value="recipient.details"
        :label="t('panel.alerts.details')"
        :hint="t('panel.alerts.details.hint')"
        @update:model-value="setDetails"
      />
      <PanelChoice
        :model-value="recipient.language"
        :label="t('panel.alerts.language')"
        :options="Object.entries(LANGUAGES).map(([value, { name: label }]) => ({ value, label }))"
        @update:model-value="update({ language: $event as Language })"
      />
    </fieldset>
    <p
      v-if="problem && problem !== 'gone' && problem !== 'refused'"
      class="note note-warning"
      role="alert"
    >
      {{ t(`panel.alerts.problem.${problem}`) }}
    </p>
    <div
      v-if="can('alerts.write')"
      class="row"
    >
      <button
        class="button button-quiet"
        type="button"
        :disabled="busy || !canTest"
        :aria-label="t('panel.alerts.test.name', { name })"
        @click="test"
      >
        {{ t('panel.alerts.test') }}
      </button>
      <button
        class="button button-quiet"
        type="button"
        :disabled="busy"
        :aria-label="t('panel.alerts.remove.title', { name })"
        @click="remove"
      >
        {{ t('panel.alerts.remove') }}
      </button>
    </div>
  </article>
</template>

<style scoped>
h3 { margin: 0; }
fieldset { display: grid; gap: 0.75rem; margin: 0; padding: 0; border: 0; min-inline-size: 0; }
legend { padding: 0; margin-block-end: 0.5rem; font-weight: 600; }
</style>
