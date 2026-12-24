<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const PAGE = 30
const { t, date } = useLanguage()
const operation = useOperation()
const { busy, problem, act } = useAction()
const { actorName, operationName, targetName, targetLink } = useActivityText()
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
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.activity.title')"
      :text="t('panel.activity.intro')"
    />
    <PanelFailed
      v-if="error || !rows"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <ul class="list card">
        <li
          v-for="row in rows"
          :key="row.id"
        >
          <details>
            <summary>
              <strong><bdi>{{ actorName(row.actorLabel) }}</bdi></strong>
              <span
                v-if="row.actorType === 'mcp'"
                class="badge badge-brand"
              >{{ t('panel.activity.agent') }}</span>
              · {{ operationName(row.operation) }} · <bdi>{{ targetName(row.target) }}</bdi>
              <small>{{ date(row.at, { time: true }) }}</small>
            </summary>
            <NuxtLink
              v-if="targetLink(row.target)"
              :to="targetLink(row.target)!"
              class="open"
            >
              {{ t('panel.activity.open') }}
            </NuxtLink>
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
summary { padding-block: 0.5rem; font-weight: 400; overflow-wrap: anywhere; }
small { display: block; color: var(--color-text-muted); }
.open { display: inline-grid; align-items: center; min-block-size: 44px; }
</style>
