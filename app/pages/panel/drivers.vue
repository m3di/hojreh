<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
useHead({ title: () => t('panel.drivers.title') })
const { data: drivers, error, refresh } = await useAsyncData('panel-drivers', () => operation('drivers.list', {}), { deep: false })
/** Ways to pay and messages to staff have pages of their own. */
const KINDS = ['shipping', 'storage'] as const
const groups = computed(() => KINDS.map(kind => ({ kind, items: drivers.value?.filter(driver => driver.kind === kind) ?? [] })).filter(({ items }) => items.length))
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.drivers.title')"
      :text="t('panel.drivers.intro')"
    />
    <PanelFailed
      v-if="error || !drivers"
      :error="error"
      @retry="refresh()"
    />
    <section
      v-for="group in groups"
      v-else
      :key="group.kind"
      class="stack"
    >
      <h2>{{ t(`panel.drivers.kind.${group.kind}`) }}</h2>
      <PanelDriver
        v-for="driver in group.items"
        :key="driver.id"
        :driver="driver"
      />
    </section>
  </div>
</template>
