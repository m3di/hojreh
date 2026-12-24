<script setup lang="ts">
import type { OperationOutput } from '~~/server/operations'
import type { Serialized } from '~/composables/useOperation'
import { countryName } from '#shared/regions'

/** Who gets the parcel: to call by a tap, and to copy onto it. */
const props = defineProps<{ customer: Serialized<OperationOutput<'orders.get-customer'>> }>()
const { t, pick, listed, language } = useLanguage()
const { phoneText } = useOrderText()
const { done } = useToast()

const written = computed(() => props.customer.writtenByCustomer)
const phone = computed(() => phoneText(props.customer.phone))
const place = computed(() => listed([
  ...written.value.country === 'IR' ? [] : [countryName(written.value.country, language.value)],
  pick(written.value.province), written.value.city,
]))
const label = computed(() => [
  written.value.name, place.value, written.value.address, ...written.value.postalCode ? [t('panel.orders.postalCode', { code: written.value.postalCode })] : [], phone.value,
].join('\n'))
const field = useTemplateRef<HTMLTextAreaElement>('field')
const byHand = ref(false)
async function copy() {
  if (await copyText(label.value)) return done('panel.orders.customer.copied')
  // The browser refused, so the text is shown marked, for copying by hand.
  byHand.value = true
  await nextTick()
  field.value?.select()
}
</script>

<template>
  <section class="card">
    <h2>{{ t('panel.orders.customer') }}</h2>
    <address>
      <strong><bdi>{{ written.name }}</bdi></strong>
      <span><bdi>{{ place }}</bdi></span>
      <span><bdi>{{ written.address }}</bdi></span>
      <span v-if="written.postalCode">{{ t('panel.orders.postalCode', { code: written.postalCode }) }}</span>
      <bdi dir="ltr">{{ phone }}</bdi>
    </address>
    <div class="row">
      <a
        class="button button-quiet"
        :href="`tel:${customer.phone}`"
      ><PanelIcon name="phone" />{{ t('panel.orders.customer.call') }}</a>
      <button
        class="button button-quiet"
        type="button"
        @click="copy"
      >
        {{ t('panel.orders.customer.copy') }}
      </button>
    </div>
    <textarea
      v-if="byHand"
      ref="field"
      :value="label"
      :aria-label="t('panel.orders.customer')"
      readonly
    />
    <p
      v-if="written.note"
      class="note"
    >
      <strong>{{ t('panel.orders.customer.note') }}</strong> <bdi>{{ written.note }}</bdi>
    </p>
  </section>
</template>

<style scoped>
address { display: grid; gap: 0.25rem; justify-items: start; font-style: normal; overflow-wrap: anywhere; }
</style>
