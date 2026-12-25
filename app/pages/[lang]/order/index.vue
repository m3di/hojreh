<script setup lang="ts">
import { orderPath } from '#shared/paths'

const { t, language } = useLanguage()
const explain = useProblem()
const number = ref('')
const phone = ref('')
const busy = ref(false)
/** Set when the form was sent without a script. */
const failed = useRoute().query.problem
const problem = ref(failed === 'none' ? t('shop.order.notFound') : failed === 'often' ? t('shop.problem.often') : failed ? t('shop.problem.other') : '')
usePageHead(() => ({ title: t('shop.order.track'), noindex: true }))

async function find() {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  try {
    const found = await $fetch<{ number: string, key: string }>('/api/storefront/orders/find', { method: 'POST', body: { number: number.value, phone: phone.value } })
    await navigateTo(orderPath(language.value, found.number, found.key))
  }
  catch (error) {
    problem.value = ['not_found', 'invalid_input'].includes(apiFailure(error).code) ? t('shop.order.notFound') : explain(error)
  }
  busy.value = false
}
</script>

<template>
  <div class="wrap page">
    <h1>{{ t('shop.order.track') }}</h1>
    <p>{{ t('shop.order.track.text') }}</p>
    <form
      method="post"
      action="/api/storefront/orders/find"
      @submit.prevent="find"
    >
      <input
        type="hidden"
        name="language"
        :value="language"
      >
      <FormField
        v-model="number"
        :label="t('shop.order.number')"
        name="number"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        dir="ltr"
        placeholder="O-"
        maxlength="20"
        required
      />
      <FormField
        v-model="phone"
        :label="t('shop.checkout.phone')"
        type="tel"
        name="phone"
        inputmode="tel"
        autocomplete="tel"
        dir="ltr"
        maxlength="30"
        required
      />
      <p
        class="problem"
        role="alert"
      >
        {{ problem }}
      </p>
      <button
        class="button"
        :disabled="busy"
      >
        {{ t('shop.order.show') }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.page { max-inline-size: 30rem; padding-block-start: calc(var(--space) * 1.5); }
.problem { color: var(--color-danger-text); }
.button { inline-size: 100%; min-block-size: 48px; }
</style>
