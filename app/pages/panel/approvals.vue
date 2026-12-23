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

const openPreview = () => act(async () => {
  // Opened before waiting for the server: browsers block windows that open later.
  const page = window.open('', '_blank')
  try {
    const { url } = await operation('theme.preview', {})
    if (page) page.location.href = url
    else await navigateTo(url, { external: true })
  }
  catch (error) {
    page?.close()
    throw error
  }
})

/** Operations with a name in the panel's languages. The others are described in English. */
const NAMES: Record<string, MessageKey> = {
  'catalog.change-prices': 'panel.approvals.operation.catalog.change-prices',
  'catalog.delete-category': 'panel.approvals.operation.catalog.delete-category',
  'catalog.delete-product': 'panel.approvals.operation.catalog.delete-product',
  'catalog.delete-variant': 'panel.approvals.operation.catalog.delete-variant',
  'media.delete': 'panel.approvals.operation.media.delete',
  'theme.publish': 'panel.approvals.operation.theme.publish',
}
const nameOf = (item: { operation: string, description: string }) => {
  const key = NAMES[item.operation]
  return key ? t(key) : item.description
}
const statusText = (status: string) => t(`panel.approvals.status.${status}` as MessageKey)
</script>

<template>
  <div>
    <h1>{{ t('panel.approvals.title') }}</h1>
    <p>{{ t('panel.approvals.intro') }}</p>
    <FormError :message="problem" />
    <p role="status">
      <template v-if="outcome">
        <bdi>{{ outcome.reference }}</bdi>: {{ statusText(outcome.status) }}
      </template>
    </p>
    <template v-if="error || !data">
      <FormError :message="failureMessage(error)" />
      <button
        class="button"
        type="button"
        @click="refresh()"
      >
        {{ t('panel.retry') }}
      </button>
    </template>
    <template v-else>
      <section>
        <h2>{{ t('panel.approvals.waiting') }}</h2>
        <p v-if="!data.waiting.length">
          {{ t('panel.approvals.none') }}
        </p>
        <article
          v-for="item in data.waiting"
          :key="item.reference"
          :aria-labelledby="`title-${item.reference}`"
        >
          <h3 :id="`title-${item.reference}`">
            {{ nameOf(item) }}
          </h3>
          <p class="facts">
            <bdi>{{ item.reference }}</bdi> ·
            {{ t('panel.approvals.by', { who: item.requestedBy }) }} ·
            {{ date(item.createdAt, { time: true }) }} ·
            {{ t('panel.approvals.expires', { date: date(item.expiresAt, { time: true }) }) }}
          </p>
          <PanelRequestChanges :request="item" />
          <p v-if="!item.mayDecide">
            {{ t('panel.approvals.notAllowed') }}
          </p>
          <div class="actions">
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
              v-if="item.operation === 'theme.publish' && can('theme.write')"
              class="button button-quiet"
              type="button"
              :disabled="busy"
              @click="openPreview"
            >
              {{ t('panel.approvals.preview') }}
            </button>
          </div>
        </article>
      </section>
      <section v-if="data.decided.length">
        <h2>{{ t('panel.approvals.decided') }}</h2>
        <ul>
          <li
            v-for="item in data.decided"
            :key="item.reference"
          >
            <bdi>{{ item.reference }}</bdi> · {{ nameOf(item) }} ·
            <strong>{{ statusText(item.status) }}</strong> · {{ date(item.decidedAt ?? item.expiresAt, { time: true }) }}
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
section { margin-block-end: calc(var(--space) * 2.5); }
article { margin-block-end: var(--space); padding: var(--space); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface-raised); }
.facts { color: var(--color-text-muted); }
.actions { display: flex; flex-wrap: wrap; gap: var(--space); }
</style>
