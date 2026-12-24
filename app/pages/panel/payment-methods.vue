<script setup lang="ts">
definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
useHead({ title: () => t('panel.payments.title') })
const { data, error, refresh } = await useAsyncData('panel-payment-methods', async () => {
  const [drivers, check] = await Promise.all([operation('drivers.list', {}), operation('selling.check', {})])
  return { methods: drivers.filter(driver => driver.kind === 'payment'), check }
}, { deep: false })
const real = computed(() => data.value?.methods.filter(method => !method.testOnly) ?? [])
const testing = computed(() => data.value?.methods.filter(method => method.testOnly) ?? [])
// The forms keep what was typed in the others, so only the state of the shop is asked again.
const check = ref(data.value?.check ?? null)
watch(data, value => void (check.value = value?.check ?? null))
const saved = async () => { check.value = await operation('selling.check', {}).catch(() => check.value) }
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.payments.title')"
      :text="t('panel.payments.intro')"
    />
    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <PanelLostSecrets
        v-if="check"
        :methods="check.unreadable"
        here
      />
      <PanelSellingState
        v-if="check"
        :check="check"
        here="/panel/payment-methods"
      />
      <PanelDriver
        v-for="method in real"
        :key="method.id"
        :driver="method"
        @saved="saved"
      />
      <details
        v-if="testing.length"
        :open="testing.some(method => method.enabled) || undefined"
      >
        <summary>{{ t('panel.payments.testing') }}</summary>
        <div class="stack">
          <p>{{ t('panel.payments.testing.text') }}</p>
          <PanelDriver
            v-for="method in testing"
            :key="method.id"
            :driver="method"
            @saved="saved"
          />
        </div>
      </details>
    </template>
  </div>
</template>
