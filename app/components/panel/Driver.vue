<script setup lang="ts">
import type { OperationInput, OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { readForm } from '~/forms/fields'
import type { JsonSchema } from '~/forms/fields'
import { faultProblems, findFaults, isMoved, startValue, toInput } from '~/forms/values'
import type { Problem } from '~/utils/failure'

/** The settings of one driver, from its own description. Secrets can be set and replaced here, and never read. */
type Driver = Serialized<OperationOutput<'drivers.list'>>[number]
const props = defineProps<{ driver: Driver }>()
const emit = defineEmits<{ saved: [] }>()
const { t, pick } = useLanguage()
const operation = useOperation()
const text = useFieldText()
const { done } = useToast()
const { confirm } = useConfirm()

interface DriverForm { enabled: boolean, settings: Record<string, unknown>, /** Empty: as it is. Null: to be removed. */ secrets: Record<string, string | null> }
const all = readForm(props.driver.settingsSchema as JsonSchema)
const secretFields = all.fields.filter(field => props.driver.secretFields.includes(field.key))
const form = { ...all, fields: all.fields.filter(field => !props.driver.secretFields.includes(field.key)) }
const stored = ref(props.driver.secretsSet)
/** Stored with another key of the server, and not entered again yet. */
const lost = ref(props.driver.secretsUnreadable)
const noSecrets = () => Object.fromEntries(secretFields.map(field => [field.key, '']))
const scope = `driver.${props.driver.kind}.${props.driver.id}`
/** What the owner has to know or fetch before this works, for the services somebody wrote it for. */
const help = computed(() => {
  const key = `panel.drivers.help.${props.driver.kind}.${props.driver.id}`
  return hasMessage(key) ? t(key) : null
})
/** Whether orders paid this way are real, as the server said last. */
const isTest = ref(props.driver.test)

const start = {
  revision: 0,
  doc: { enabled: props.driver.enabled, settings: { ...startValue(form) as object, ...props.driver.settings }, secrets: noSecrets() },
}
const isNeededAgain = (key: string, { settings, secrets }: DriverForm) => secrets[key] === ''
  && (stored.value.includes(key) || lost.value.includes(key)) && isMoved(form, props.driver.destinationFields, original.value.settings, settings)
const { form: doc, original, dirty, busy, problem, problems, submit, discard } = useEditor<DriverForm>({
  start,
  // Drivers have no revision, so nothing is ever out of date.
  load: async () => start,
  clean: value => ({ ...value, settings: toInput(form, value.settings) as Record<string, unknown> }),
  check: ({ enabled, settings, secrets }): Record<string, Problem> => ({
    ...faultProblems(findFaults(form, toInput(form, settings)), 'settings'),
    // It may be switched off half filled in, but not on.
    ...enabled
      ? Object.fromEntries(secretFields.filter(field => !field.optional && !secrets[field.key] && (secrets[field.key] === null || !stored.value.includes(field.key)))
          .map(field => [`secrets.${field.key}`, { key: 'errors.issue.required' as const }]))
      : {},
    ...Object.fromEntries(secretFields.filter(field => isNeededAgain(field.key, { enabled, settings, secrets }))
      .map(field => [`secrets.${field.key}`, { key: 'errors.reason.secret_needed_again' as const }])),
  }),
  explain: error => Object.fromEntries(Object.entries(fieldProblems(error))
    .map(([path, value]) => [`${props.driver.secretFields.includes(path) ? 'secrets' : 'settings'}.${path}`, value])),
  async save(patch, _revision, value) {
    const secrets = Object.fromEntries(Object.entries(value.secrets).filter(([, secret]) => secret !== ''))
    const { kind, id } = props.driver
    const saved = await operation('drivers.configure', {
      kind, id, ...props.driver.alwaysOn ? {} : { enabled: value.enabled }, patch: { ...patch.settings as object, ...secrets },
    } as OperationInput<'drivers.configure'>)
    stored.value = [...new Set([...stored.value, ...Object.keys(secrets)])].filter(key => secrets[key] !== null)
    lost.value = lost.value.filter(key => !(key in secrets))
    done('panel.drivers.saved', { name: pick(props.driver.name) })
    isTest.value = saved.test
    emit('saved')
    return { doc: { ...value, settings: { ...value.settings, ...saved.settings }, secrets: noSecrets() }, revision: 0 }
  },
})

/** Switched on for testing just now: by itself, or because it became a test. */
const startsTest = () => doc.value.enabled
  && ((props.driver.testOnly && !original.value.enabled) || (doc.value.settings.sandbox === true && !(original.value.enabled && original.value.settings.sandbox === true)))
const showsSettings = computed(() => props.driver.alwaysOn || doc.value.enabled || stored.value.length > 0 || lost.value.length > 0 || Object.keys(props.driver.settings).length > 0)

async function save() {
  if (startsTest() && !await confirm({
    title: { key: 'panel.drivers.test.title', values: { name: pick(props.driver.name) } },
    lines: [{ key: 'panel.drivers.test.text' }],
    confirm: 'panel.drivers.test.confirm',
    danger: true,
  })) return
  await submit()
}
</script>

<template>
  <form
    class="card"
    novalidate
    @submit.prevent="save"
  >
    <div class="row">
      <h3 class="grow">
        <bdi>{{ pick(driver.name) }}</bdi>
      </h3>
      <span
        v-if="driver.testOnly || (isTest && original.enabled)"
        class="badge badge-bad"
      >{{ t('panel.drivers.test') }}</span>
      <span
        class="badge"
        :class="{ 'badge-good': original.enabled }"
      >{{ t(original.enabled ? 'panel.drivers.on' : 'panel.drivers.off') }}</span>
    </div>
    <p
      v-if="driver.alwaysOn && !all.fields.length"
      class="muted"
    >
      {{ t('panel.drivers.nothing') }}
    </p>
    <p
      v-if="isTest && original.enabled"
      class="note note-warning"
    >
      {{ t('panel.drivers.test.on') }}
    </p>
    <p
      v-if="help"
      class="muted help"
    >
      {{ help }}
    </p>
    <PanelToggle
      v-if="!driver.alwaysOn"
      v-model="doc.enabled"
      :label="t(driver.kind === 'payment' ? 'panel.payments.use' : 'panel.drivers.use')"
    />
    <PanelSchemaForm
      v-if="showsSettings"
      v-model="doc.settings"
      :form="form"
      :scope="scope"
      :problems="problems"
      path="settings"
    />
    <PanelField
      v-for="field in showsSettings ? secretFields : []"
      :key="field.key"
      v-slot="{ field: bind }"
      :label="text.label(field, scope)"
      :hint="t(doc.secrets[field.key] === null ? 'panel.drivers.secret.removed' : isNeededAgain(field.key, doc) ? 'errors.reason.secret_needed_again' : stored.includes(field.key) ? 'panel.drivers.secret.stored' : lost.includes(field.key) ? 'panel.drivers.secret.lost' : 'panel.drivers.secret.empty')"
      :problem="problems[`secrets.${field.key}`]"
    >
      <input
        v-bind="bind"
        v-model="doc.secrets[field.key]"
        type="password"
        autocomplete="off"
        dir="ltr"
        :disabled="doc.secrets[field.key] === null"
      >
      <button
        v-if="stored.includes(field.key) && !doc.secrets[field.key]"
        class="button-link remove"
        type="button"
        @click="doc.secrets[field.key] = doc.secrets[field.key] === null ? '' : null"
      >
        {{ t(doc.secrets[field.key] === null ? 'panel.drivers.secret.keep' : 'panel.drivers.secret.remove') }}
      </button>
    </PanelField>
    <template v-if="!driver.alwaysOn || all.fields.length">
      <FormError :message="problem" />
      <div class="row">
        <button
          class="button"
          :disabled="busy || !dirty"
        >
          {{ busy ? t('panel.saving') : t('panel.save') }}
        </button>
        <button
          v-if="dirty"
          class="button button-quiet"
          type="button"
          @click="discard"
        >
          {{ t('panel.discard') }}
        </button>
      </div>
    </template>
  </form>
</template>

<style scoped>
.remove { justify-self: start; }
.help { white-space: pre-line; }
</style>
