<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const PAGE = 30
const { t, date } = useLanguage()
const operation = useOperation()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.activity.title') })

const { data: rows, error, refresh } = await useAsyncData('panel-activity', () => operation('audit.list', { limit: PAGE }), { deep: true })
const hasMore = ref(rows.value?.length === PAGE)

const loadMore = () => act(async () => {
  const next = await operation('audit.list', { limit: PAGE, before: rows.value!.at(-1)!.id })
  rows.value!.push(...next)
  hasMore.value = next.length === PAGE
})
</script>

<template>
  <div>
    <h1>{{ t('panel.activity.title') }}</h1>
    <p>{{ t('panel.activity.intro') }}</p>
    <template v-if="error || !rows">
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
      <ul>
        <li
          v-for="row in rows"
          :key="row.id"
        >
          <details>
            <summary>
              <strong><bdi>{{ row.actorLabel }}</bdi></strong>
              <span
                v-if="row.actorType === 'mcp'"
                class="agent"
              >{{ t('panel.activity.agent') }}</span>
              · <bdi>{{ row.operation }}</bdi> · <bdi>{{ row.target }}</bdi>
              <small>{{ date(row.at, { time: true }) }}</small>
            </summary>
            <PanelChangeList :changes="[row]" />
          </details>
        </li>
      </ul>
      <FormError :message="problem" />
      <button
        v-if="hasMore"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="loadMore"
      >
        {{ t('panel.activity.more') }}
      </button>
    </template>
  </div>
</template>

<style scoped>
ul { margin: 0; padding: 0; list-style: none; }
li { border-block-end: 1px solid var(--color-border); }
summary { min-block-size: 44px; padding-block: 0.5rem; cursor: pointer; overflow-wrap: anywhere; }
small { display: block; color: var(--color-text-muted); }
.agent { margin-inline: 0.25rem; padding-inline: 0.5rem; border-radius: var(--radius); background: var(--color-primary-soft); color: var(--color-on-primary-soft); font-size: 0.875rem; }
</style>
