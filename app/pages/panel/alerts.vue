<script setup lang="ts">
import type { AlertTarget } from '#shared/alerts'
import type { OperationOutput } from '~~/server/operations'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date, language } = useLanguage()
const { number } = useOrderText()
const operation = useOperation()
const shop = useShop()
const can = useCan()
const { done } = useToast()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.alerts.title') })

const { data, error, refresh } = await useAsyncData('panel-alerts', async () => {
  const [state, drivers] = await Promise.all([operation('alerts.list', {}), can('drivers.manage') ? operation('drivers.list', {}) : []])
  return { state, driver: drivers.find(({ kind }) => kind === 'messaging') ?? null }
}, { deep: false })
/** Asked for again on its own, so that the form keeps what was typed. */
const state = shallowRef(data.value?.state ?? null)
watch(data, value => void (state.value = value?.state ?? null))
const look = async () => { state.value = await operation('alerts.list', {}).catch(() => state.value) }

const check = () => act(async () => {
  await look()
  if (state.value?.on) await operation('alerts.check', {})
  await look()
})

/** The link that is shown. Only its hash is stored, so it cannot be shown again. */
const link = ref<{ id: string, url: string, expiresAt: string, target: AlertTarget } | null>(null)
const target = ref<AlertTarget>('person')
const isExpired = ref(false)
/** Why no link was made, said beside the button that was pressed. */
const refusal = ref<OperationOutput<'alerts.create-link'>['problem']>(null)
const isOpen = computed({ get: () => link.value !== null, set: value => void (value || (link.value = null)) })
const connect = (chosen: AlertTarget) => act(async () => {
  target.value = chosen
  const made = await operation('alerts.create-link', { target: chosen, language: language.value })
  refusal.value = made.problem
  link.value = made.link && { ...made.link, target: chosen }
  isExpired.value = false
  await look()
})

/** While the link is shown, looks whether somebody has opened it. */
let timer: ReturnType<typeof setTimeout> | undefined
async function follow() {
  const shown = link.value
  if (!shown) return
  await look()
  if (link.value?.id !== shown.id) return
  const used = state.value?.links.find(item => item.id === shown.id && item.used)
  if (used) {
    link.value = null
    done('panel.alerts.connected', { name: state.value?.recipients.find(item => item.id === used.recipient)?.name || t('panel.alerts.nameless') })
    return
  }
  isExpired.value = Date.parse(shown.expiresAt) < Date.now()
  if (!isExpired.value) timer = setTimeout(follow, 3000)
}
watch(() => link.value?.id, (id) => {
  clearTimeout(timer)
  if (id) timer = setTimeout(follow, 3000)
})
onBeforeUnmount(() => clearTimeout(timer))

const timeOf = (value: string) => new Intl.DateTimeFormat(language.value === 'fa' ? 'fa-IR' : 'en-US', { timeStyle: 'short', timeZone: shop.value.settings.timeZone }).format(new Date(value))
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.alerts.title')"
      :text="t('panel.alerts.intro')"
    />
    <PanelFailed
      v-if="error || !data || !state"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <section
        class="note stack"
        :class="{ 'note-warning': state.problem, 'note-good': state.on && state.bot && !state.problem }"
        role="status"
      >
        <template v-if="!state.on">
          <p>{{ t(can('drivers.manage') ? 'panel.alerts.off' : 'panel.alerts.off.owner') }}</p>
        </template>
        <template v-else-if="state.problem">
          <h2 class="row">
            <PanelIcon name="warning" /><span class="grow">{{ t('panel.alerts.problem') }}</span>
          </h2>
          <p>{{ t(`panel.alerts.problem.${state.problem}`) }}</p>
        </template>
        <p v-else-if="state.bot">
          {{ t('panel.alerts.works', { bot: `@${state.bot}` }) }}
        </p>
        <p v-if="state.on && state.deliveredAt">
          {{ t('panel.alerts.delivered', { date: date(state.deliveredAt, { time: true }) }) }}
        </p>
        <p v-if="state.on && state.waiting">
          {{ t('panel.alerts.waiting', { count: number(state.waiting) }) }}
        </p>
        <p v-if="state.missed">
          {{ t('panel.alerts.missed', { count: number(state.missed) }) }}
        </p>
        <button
          v-if="state.on && (state.problem || !state.bot) && can('alerts.write')"
          class="button button-quiet start"
          type="button"
          :disabled="busy"
          @click="check"
        >
          {{ t(busy ? 'panel.alerts.checking' : 'panel.alerts.check') }}
        </button>
      </section>

      <PanelDriver
        v-if="data.driver"
        :driver="data.driver"
        @saved="check"
      />

      <section
        v-if="state.on || state.recipients.length"
        class="stack"
      >
        <h2>{{ t('panel.alerts.people') }}</h2>
        <p
          v-if="!state.recipients.length"
          class="muted"
        >
          {{ t('panel.alerts.people.none') }}
        </p>
        <p
          v-else
          class="muted"
        >
          {{ t('panel.alerts.people.staff') }}
        </p>
        <PanelAlertRecipient
          v-for="recipient in state.recipients"
          :key="recipient.id"
          :recipient="recipient"
          :can-test="state.on"
          @changed="look"
        />
        <FormError :message="problem" />
        <p
          v-if="refusal"
          class="note note-warning"
          role="alert"
        >
          {{ t(`panel.alerts.problem.${refusal}`) }}
        </p>
        <div
          v-if="state.on && can('alerts.write')"
          class="row"
        >
          <button
            v-for="kind in (['person', 'group'] as const)"
            :key="kind"
            class="button"
            :class="{ 'button-quiet': kind === 'group' }"
            type="button"
            :disabled="busy"
            @click="connect(kind)"
          >
            <PanelIcon name="plus" />{{ t(`panel.alerts.add.${kind}`) }}
          </button>
        </div>
      </section>
    </template>

    <PanelDialog
      v-model="isOpen"
      :title="t(`panel.alerts.link.${target}`)"
    >
      <template v-if="link">
        <template v-if="isExpired">
          <p>{{ t('panel.alerts.link.expired') }}</p>
          <button
            class="button"
            type="button"
            :disabled="busy"
            @click="connect(target)"
          >
            {{ t('panel.alerts.link.new') }}
          </button>
        </template>
        <template v-else>
          <p>{{ t(`panel.alerts.link.${link.target}.text`) }}</p>
          <PanelCopyText
            :text="link.url"
            :label="t('panel.alerts.link.label')"
          />
          <a
            class="button"
            :href="link.url"
            target="_blank"
            rel="noopener noreferrer"
          >{{ t('panel.alerts.link.open') }}</a>
          <p class="muted">
            {{ t('panel.alerts.link.once', { time: timeOf(link.expiresAt) }) }}
          </p>
          <p role="status">
            {{ state?.problem ? t(`panel.alerts.problem.${state.problem}`) : t('panel.alerts.link.waiting') }}
          </p>
        </template>
      </template>
    </PanelDialog>
  </div>
</template>

<style scoped>
.start { justify-self: start; }
</style>
