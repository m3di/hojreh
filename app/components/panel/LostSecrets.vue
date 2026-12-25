<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'

/** The key of the server has changed, so stored secrets cannot be read. Says what that means and what to do. */
defineProps<{ methods: OperationOutput<'selling.check'>['unreadable'], /** The reader is where they can be entered. */ here?: boolean }>()
const { t, pick, listed } = useLanguage()
const can = useCan()
</script>

<template>
  <section
    v-if="methods.length"
    class="note note-warning stack"
  >
    <h2 class="row">
      <PanelIcon name="warning" /><span class="grow">{{ t('panel.payments.lost') }}</span>
    </h2>
    <p>{{ t('panel.payments.lost.text', { methods: listed(methods.map(method => pick(method.name))) }) }}</p>
    <ul>
      <li>{{ t('panel.payments.lost.key') }}</li>
      <li>{{ t('panel.payments.lost.same') }}</li>
      <li>{{ t('panel.payments.lost.links') }}</li>
    </ul>
    <template v-if="!here">
      <NuxtLink
        v-if="can('drivers.manage')"
        to="/panel/payment-methods"
        class="button"
      >
        {{ t('panel.payments.title') }}
      </NuxtLink>
      <p v-else>
        {{ t('panel.selling.blocker.owner') }}
      </p>
    </template>
  </section>
</template>

<style scoped>
ul { display: grid; gap: 0.5rem; margin: 0; padding-inline-start: 1.25rem; }
</style>
