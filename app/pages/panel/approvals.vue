<script setup lang="ts">
import type { MessageKey } from '~/utils/messages'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const operation = useOperation()
const can = useCan()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.approvals.title') })

const { data, error, refresh } = await useAsyncData('panel-approvals', async () => {
  const [waiting, decided] = await Promise.all([
    operation('approvals.list', { status: 'waiting', limit: 20 }),
    operation('approvals.list', { status: 'decided', limit: 20 }),
  ])
  const details = await Promise.all(waiting.map(({ reference }) => operation('approvals.get', { reference })))
  // For staff the operation always answers with the changes; the shorter answer is for agents.
  return { waiting: details.filter(item => 'changes' in item), decided }
})

const waiting = useWaitingApprovals()
const countWaiting = () => void (data.value && (waiting.value = data.value.waiting.length))
// The menu is drawn before this page, so on the server it would differ from what the browser draws.
onMounted(countWaiting)
watch(data, countWaiting)

const outcome = ref<{ reference: string, status: string } | null>(null)

const decide = (reference: string, verb: 'approve' | 'reject') => act(async () => {
  outcome.value = null
  try {
    outcome.value = await operation(`approvals.${verb}`, { reference })
  }
  finally {
    // Also after a failure: somebody else may have decided in the meantime.
    await refresh()
  }
})

const preview = useDraftPreview()
const openPreview = ({ changes }: { changes: { target: string }[] }) => act(() => preview(changes.map(({ target }) => /^T-\d+/.exec(target)?.[0]).find(Boolean)))

const { actorName, operationName } = useActivityText()
/** Operations without a name in the panel's languages are described in English. */
const nameOf = (item: { operation: string, description: string }) => operationName(item.operation, item.description)
const statusText = (status: string) => t(`panel.approvals.status.${status}` as MessageKey)
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.approvals.title')"
      :text="t('panel.approvals.intro')"
    />
    <FormError :message="problem" />
    <div role="status">
      <p
        v-if="outcome"
        class="note"
        :class="{ 'note-good': outcome.status === 'approved' }"
      >
        <bdi>{{ outcome.reference }}</bdi>: {{ statusText(outcome.status) }}
      </p>
    </div>
    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <section class="stack">
        <h2>{{ t('panel.approvals.waiting') }}</h2>
        <p v-if="!data.waiting.length">
          {{ t('panel.approvals.none') }}
        </p>
        <article
          v-for="item in data.waiting"
          :key="item.reference"
          class="card"
          :aria-labelledby="`title-${item.reference}`"
        >
          <h3 :id="`title-${item.reference}`">
            {{ nameOf(item) }}
          </h3>
          <p class="muted">
            <bdi>{{ item.reference }}</bdi> ·
            {{ t('panel.approvals.by', { who: actorName(item.requestedBy) }) }} ·
            {{ date(item.createdAt, { time: true }) }} ·
            {{ t('panel.approvals.expires', { date: date(item.expiresAt, { time: true }) }) }}
          </p>
          <PanelRequestChanges :request="item" />
          <p v-if="!item.mayDecide">
            {{ t('panel.approvals.notAllowed') }}
          </p>
          <div class="row">
            <template v-if="item.mayDecide">
              <button
                class="button"
                type="button"
                :disabled="busy"
                :aria-describedby="`title-${item.reference}`"
                @click="decide(item.reference, 'approve')"
              >
                {{ t('panel.approvals.approve') }}
              </button>
              <button
                class="button button-quiet"
                type="button"
                :disabled="busy"
                :aria-describedby="`title-${item.reference}`"
                @click="decide(item.reference, 'reject')"
              >
                {{ t('panel.approvals.reject') }}
              </button>
            </template>
            <button
              v-if="['theme.publish', 'pages.publish'].includes(item.operation) && can('theme.write')"
              class="button button-quiet"
              type="button"
              :disabled="busy"
              @click="openPreview(item)"
            >
              {{ t('panel.approvals.preview') }}
            </button>
          </div>
        </article>
      </section>
      <section
        v-if="data.decided.length"
        class="card"
      >
        <h2>{{ t('panel.approvals.decided') }}</h2>
        <ul class="list">
          <li
            v-for="item in data.decided"
            :key="item.reference"
            class="item"
          >
            <span class="item-text">
              <strong>{{ nameOf(item) }}</strong>: {{ statusText(item.status) }}
              <small><bdi>{{ item.reference }}</bdi> · {{ date(item.decidedAt ?? item.expiresAt, { time: true }) }}</small>
            </span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
