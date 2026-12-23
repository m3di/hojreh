<script setup lang="ts">
import type { Permission } from '#shared/permissions'
import type { MessageKey } from '~/utils/messages'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, date } = useLanguage()
const operation = useOperation()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.connections.title') })

const { data, error, refresh } = await useAsyncData('panel-connections', () => operation('connections.list', {}))

const usual = () => data.value?.scopes.filter(item => !item.private).map(item => item.scope) ?? []
const form = reactive({ name: '', days: 90 as 30 | 90 | 365, scopes: usual() as Permission[] })
const created = ref<string | null>(null)

const create = () => act(async () => {
  const { token } = await operation('connections.create-token', { ...form })
  created.value = token
  Object.assign(form, { name: '', scopes: usual() })
  await refresh()
})

function revoke(reference: string, name: string) {
  if (!window.confirm(t('panel.connections.revoke.confirm', { name }))) return
  return act(async () => {
    await operation('connections.revoke', { reference })
    await refresh()
  })
}
</script>

<template>
  <div>
    <h1>{{ t('panel.connections.title') }}</h1>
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
        <h2>{{ t('panel.connections.guide.title') }}</h2>
        <p>{{ t('panel.connections.guide.intro') }}</p>
        <PanelCopyText
          :text="data.endpoint"
          :label="t('panel.connections.endpoint')"
        />
        <h3>{{ t('panel.connections.guide.claude') }}</h3>
        <ol>
          <li>{{ t('panel.connections.guide.claude.1') }}</li>
          <li>{{ t('panel.connections.guide.claude.2') }}</li>
          <li>{{ t('panel.connections.guide.claude.3') }}</li>
          <li>{{ t('panel.connections.guide.claude.4') }}</li>
        </ol>
        <h3>{{ t('panel.connections.guide.code') }}</h3>
        <p>{{ t('panel.connections.guide.code.text') }}</p>
        <PanelCopyText
          :text="`claude mcp add --transport http shop ${data.endpoint}`"
          :label="t('panel.connections.guide.code')"
        />
        <p>{{ t('panel.connections.guide.start') }}</p>
      </section>

      <section>
        <h2>{{ t('panel.connections.active') }}</h2>
        <FormError :message="problem" />
        <p v-if="!data.connections.length">
          {{ t('panel.connections.none') }}
        </p>
        <ul class="list">
          <li
            v-for="item in data.connections"
            :key="item.reference"
          >
            <div>
              <strong><bdi>{{ item.name }}</bdi></strong> · <bdi>{{ item.reference }}</bdi>
              <small>
                {{ t(item.kind === 'oauth' ? 'panel.connections.kind.oauth' : 'panel.connections.kind.token') }} ·
                <bdi>{{ item.person }}</bdi> ·
                {{ item.lastUsedAt ? t('panel.connections.used', { date: date(item.lastUsedAt, { time: true }) }) : t('panel.connections.unused') }} ·
                {{ t('panel.connections.expires', { date: date(item.expiresAt) }) }}
              </small>
              <details>
                <summary>{{ t('panel.scopes.title') }}</summary>
                <ul>
                  <li
                    v-for="scope in item.scopes"
                    :key="scope"
                  >
                    {{ t(`panel.scope.${scope}` as MessageKey) }}
                  </li>
                </ul>
              </details>
            </div>
            <button
              class="button button-quiet"
              type="button"
              :disabled="busy"
              :aria-label="t('panel.connections.revoke.label', { name: item.name })"
              @click="revoke(item.reference, item.name)"
            >
              {{ t('panel.connections.revoke') }}
            </button>
          </li>
        </ul>
      </section>

      <section>
        <h2>{{ t('panel.connections.token.title') }}</h2>
        <p>{{ t('panel.connections.token.intro') }}</p>
        <div
          v-if="created"
          class="created"
          role="status"
        >
          <p>{{ t('panel.connections.token.once') }}</p>
          <PanelCopyText
            :text="created"
            :label="t('panel.connections.token.title')"
          />
          <button
            class="button button-quiet"
            type="button"
            @click="created = null"
          >
            {{ t('panel.connections.token.done') }}
          </button>
        </div>
        <form
          v-else
          @submit.prevent="create"
        >
          <label class="field">
            <span>{{ t('panel.connections.token.name') }}</span>
            <input
              v-model.trim="form.name"
              maxlength="80"
              required
            >
          </label>
          <label class="field">
            <span>{{ t('panel.connections.token.days') }}</span>
            <select v-model="form.days">
              <option
                v-for="days in [30, 90, 365]"
                :key="days"
                :value="days"
              >{{ t('panel.connections.token.dayCount', { days }) }}</option>
            </select>
          </label>
          <PanelScopeChoices
            v-model="form.scopes"
            :scopes="data.scopes"
          />
          <button
            class="button"
            :disabled="busy"
          >
            {{ t('panel.connections.token.create') }}
          </button>
        </form>
      </section>
    </template>
  </div>
</template>

<style scoped>
section { margin-block-end: calc(var(--space) * 2.5); }
.list { margin: 0; padding: 0; list-style: none; }
.list > li {
  display: flex;
  flex-wrap: wrap;
  align-items: start;
  justify-content: space-between;
  gap: var(--space);
  padding-block: var(--space);
  border-block-end: 1px solid var(--color-border);
}
.list > li > div { flex: 1 1 16rem; min-inline-size: 0; overflow-wrap: anywhere; }
small { display: block; color: var(--color-text-muted); }
summary { min-block-size: 44px; align-content: center; cursor: pointer; }
.created { padding: var(--space); border: 1px solid var(--color-border); border-radius: var(--radius); background: var(--color-surface-raised); }
</style>
