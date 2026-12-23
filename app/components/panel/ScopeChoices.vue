<script setup lang="ts">
import type { Permission } from '#shared/permissions'
import type { MessageKey } from '~/utils/messages'

/** Checkboxes for what an agent may do. Customers' personal data stands apart, with a warning. */
const chosen = defineModel<Permission[]>({ required: true })
const props = defineProps<{ scopes: { scope: Permission, private: boolean }[] }>()
const { t } = useLanguage()
const groups = computed(() => [false, true].map(isPrivate => props.scopes.filter(item => item.private === isPrivate)))
</script>

<template>
  <fieldset>
    <legend>{{ t('panel.scopes.title') }}</legend>
    <template
      v-for="(group, index) in groups"
      :key="index"
    >
      <p
        v-if="index === 1 && group.length"
        class="warning"
      >
        {{ t('panel.scopes.private') }}
      </p>
      <label
        v-for="{ scope } in group"
        :key="scope"
        class="choice"
      >
        <input
          v-model="chosen"
          type="checkbox"
          :value="scope"
        >
        <span>{{ t(`panel.scope.${scope}` as MessageKey) }}</span>
      </label>
    </template>
  </fieldset>
</template>

<style scoped>
fieldset { margin: 0 0 var(--space); padding: var(--space); border: 1px solid var(--color-border); border-radius: var(--radius); }
.choice { display: flex; align-items: center; gap: 0.75rem; min-block-size: 44px; cursor: pointer; }
.choice input { inline-size: 1.25rem; block-size: 1.25rem; flex: none; accent-color: var(--color-primary); }
.warning { margin-block: 0.5rem 0; color: var(--color-danger-text); }
</style>
