<script setup lang="ts">
import { LANGUAGE_CODES, LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import type { Settings } from '#shared/settings'
import { SOCIAL, SOCIAL_IDS } from '#shared/social'
import type { Problem } from '~/utils/failure'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t } = useLanguage()
const operation = useOperation()
const can = useCan()
const shop = useShop()
const { done } = useToast()
useHead({ title: () => t('panel.settings.title') })

const { data, error, refresh } = await useAsyncData('panel-settings', () => operation('settings.get', {}), { deep: false })

const filled = (text: object) => Object.fromEntries(Object.entries(text).filter(([, value]) => value?.trim()))
const { form, dirty, busy, problem, problems, clash, submit, discard } = useEditor<Settings>({
  start: { doc: data.value?.doc ?? shop.value.settings, revision: data.value?.revision ?? 0 },
  load: () => operation('settings.get', {}),
  clean: doc => ({ ...doc, name: filled(doc.name), description: filled(doc.description), contact: { ...doc.contact, address: filled(doc.contact.address), hours: filled(doc.contact.hours), social: filled(doc.contact.social) } }),
  check: ({ name }): Record<string, Problem> => Object.keys(filled(name)).length ? {} : { name: { key: 'errors.reason.name_needed' } },
  async save(patch, expectedRevision) {
    const saved = await operation('settings.update', { patch, expectedRevision })
    // The panel itself uses these: its name in the bar, the languages of its forms, the unit of prices, the calendar.
    shop.value = { ...shop.value, settings: saved.doc }
    done('panel.settings.saved')
    return saved
  },
})

const flipLanguage = (code: Language, on: boolean) => {
  const { languages } = form.value
  const enabled = on ? [...languages.enabled, code] : languages.enabled.filter(item => item !== code)
  form.value.languages = { enabled, default: enabled.includes(languages.default) ? languages.default : enabled[0]! }
}
const defaultLanguage = computed({ get: () => form.value.languages.default as string, set: value => void (form.value.languages.default = value as Language) })
const display = computed({ get: () => form.value.currency.display as string, set: value => void (form.value.currency.display = value as 'toman') })
const calendar = computed({ get: () => form.value.calendar as string, set: value => void (form.value.calendar = value as 'jalali') })

const ZONES = ['Asia/Tehran', 'Asia/Kabul', 'Asia/Dushanbe', 'Asia/Dubai', 'Europe/Istanbul', 'Europe/Berlin', 'Europe/London', 'America/Toronto', 'America/Los_Angeles']
const zones = computed(() => [...new Set([...ZONES, form.value.timeZone])])
const zoneText = (zone: string) => {
  const key = `panel.zone.${zone}`
  return hasMessage(key) ? t(key) : zone
}
</script>

<template>
  <PanelFailed
    v-if="error || !data"
    :error="error"
    @retry="refresh()"
  />
  <form
    v-else
    class="stack-wide"
    novalidate
    @submit.prevent="submit"
  >
    <PanelHeader
      :title="t('panel.settings.title')"
      :text="t('panel.settings.intro')"
    />

    <section class="card">
      <div class="row">
        <h2 class="grow">
          {{ t('panel.settings.about') }}
        </h2>
        <PanelContentLanguage :texts="[form.name, form.description, form.contact.address, form.contact.hours]" />
      </div>
      <PanelTranslatedInput
        v-model="form.name"
        :label="t('panel.settings.shopName')"
        :max-length="80"
        :problems="problems"
        path="name"
      />
      <PanelTranslatedInput
        v-model="form.description"
        optional
        multiline
        :label="t('panel.settings.description')"
        :hint="t('panel.settings.description.hint')"
        :max-length="200"
        :problems="problems"
        path="description"
      />
    </section>

    <section class="card">
      <h2>{{ t('panel.settings.contact') }}</h2>
      <p class="muted">
        {{ t('panel.settings.contact.text') }}
      </p>
      <div class="columns">
        <PanelField
          v-slot="{ field }"
          optional
          :label="t('panel.field.phone')"
          :problem="problems['contact.phone']"
        >
          <input
            v-bind="field"
            v-model="form.contact.phone"
            type="tel"
            dir="ltr"
            maxlength="30"
          >
        </PanelField>
        <PanelField
          v-slot="{ field }"
          optional
          :label="t('panel.field.email')"
          :problem="problems['contact.email']"
        >
          <input
            v-bind="field"
            v-model="form.contact.email"
            type="email"
            dir="ltr"
            maxlength="200"
          >
        </PanelField>
      </div>
      <PanelTranslatedInput
        v-model="form.contact.address"
        optional
        :label="t('panel.field.address')"
        :max-length="300"
        :problems="problems"
        path="contact.address"
      />
      <PanelTranslatedInput
        v-model="form.contact.hours"
        optional
        multiline
        :label="t('panel.field.hours')"
        :hint="t('panel.settings.hours.hint')"
        :max-length="300"
        :problems="problems"
        path="contact.hours"
      />
      <h3>{{ t('panel.field.social') }}</h3>
      <p class="muted">
        {{ t('panel.settings.social.hint') }}
      </p>
      <div class="columns">
        <PanelField
          v-for="id in SOCIAL_IDS"
          :key="id"
          v-slot="{ field }"
          optional
          :label="t(`panel.field.${id}`)"
          :problem="problems[`contact.social.${id}`]"
        >
          <input
            v-bind="field"
            v-model="form.contact.social[id]"
            dir="ltr"
            autocapitalize="off"
            spellcheck="false"
            :placeholder="`https://${SOCIAL[id].hosts[0]}/…`"
            maxlength="300"
          >
        </PanelField>
      </div>
    </section>

    <section class="card">
      <h2>{{ t('panel.settings.languages') }}</h2>
      <div>
        <label
          v-for="code in LANGUAGE_CODES"
          :key="code"
          class="check"
        >
          <input
            type="checkbox"
            :checked="form.languages.enabled.includes(code)"
            :disabled="form.languages.enabled.length === 1 && form.languages.enabled.includes(code)"
            @change="flipLanguage(code, ($event.target as HTMLInputElement).checked)"
          >
          {{ LANGUAGES[code].name }}
        </label>
      </div>
      <p class="muted">
        {{ t('panel.settings.languages.hint') }}
      </p>
      <PanelChoice
        v-if="form.languages.enabled.length > 1"
        v-model="defaultLanguage"
        :label="t('panel.settings.languages.default')"
        :options="form.languages.enabled.map(code => ({ value: code, label: LANGUAGES[code].name }))"
      />
      <FormError :message="problems.languages ?? null" />
    </section>

    <section class="card">
      <h2>{{ t('panel.settings.display') }}</h2>
      <PanelChoice
        v-model="display"
        :label="t('panel.settings.currency')"
        :hint="t('panel.settings.currency.hint')"
        :options="(['toman', 'rial'] as const).map(value => ({ value, label: t(`panel.option.display.${value}`) }))"
      />
      <PanelChoice
        v-model="calendar"
        :label="t('panel.settings.calendar')"
        :options="(['jalali', 'gregorian'] as const).map(value => ({ value, label: t(`panel.option.calendar.${value}`) }))"
      />
      <PanelField
        v-slot="{ field }"
        :label="t('panel.settings.timeZone')"
        :problem="problems.timeZone"
      >
        <select
          v-bind="field"
          v-model="form.timeZone"
        >
          <option
            v-for="zone in zones"
            :key="zone"
            :value="zone"
          >
            {{ zoneText(zone) }}
          </option>
        </select>
      </PanelField>
      <p v-if="can('theme.read')">
        {{ t('panel.settings.mode') }}
        <NuxtLink to="/panel/theme/style">
          {{ t('panel.settings.mode.link') }}
        </NuxtLink>
      </p>
    </section>

    <PanelSaveBar
      v-if="can('settings.write')"
      :dirty="dirty"
      :busy="busy"
      :problem="problem"
      :clash="clash"
      @discard="discard"
    />
  </form>
</template>
