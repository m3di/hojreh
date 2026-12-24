<script setup lang="ts">
import { LANGUAGES } from '#shared/languages'
import { dayOf, daysIn, monthNames, startOfDay } from '#shared/calendar-days'
import type { Day } from '#shared/calendar-days'
import type { Problem } from '~/utils/failure'

/**
 * A day in the shop's own calendar, which the date field of a browser cannot show. The model is the moment that the day
 * starts, or with `end` the moment after it, so that the day itself still counts. Null: no date.
 */
const model = defineModel<string | null>({ required: true })
const props = defineProps<{ label: string, none: string, end?: boolean, problem?: Problem | null }>()
const { t, language } = useLanguage()
const shop = useShop()
const calendar = computed(() => shop.value.settings.calendar)
const zone = computed(() => shop.value.settings.timeZone)

const DAY = 24 * 60 * 60 * 1000
const read = (value: string) => dayOf(new Date(new Date(value).getTime() - (props.end ? 1 : 0)), calendar.value, zone.value)
const today = () => dayOf(new Date(), calendar.value, zone.value)
const day = computed(() => model.value === null ? null : read(model.value))

function write(next: Day) {
  const known = { ...next, day: Math.min(next.day, daysIn(next.year, next.month, calendar.value)) }
  const start = startOfDay(known, calendar.value, zone.value)!
  // Noon of the next day, then back to its start: a day can have 23 or 25 hours.
  model.value = (props.end ? startOfDay(dayOf(new Date(start.getTime() + 1.5 * DAY), calendar.value, zone.value), calendar.value, zone.value)! : start).toISOString()
}
const isSet = computed({ get: () => model.value !== null, set: on => on ? write(day.value ?? today()) : void (model.value = null) })
const set = (part: keyof Day, event: Event) => write({ ...day.value!, [part]: Number((event.target as HTMLSelectElement).value) })

const months = computed(() => monthNames(calendar.value, LANGUAGES[language.value].locale))
const years = computed(() => {
  const now = today().year
  const own = day.value?.year ?? now
  return Array.from({ length: Math.max(own, now + 3) - Math.min(own, now) + 1 }, (_, index) => Math.min(own, now) + index)
})
const number = (value: number) => new Intl.NumberFormat(language.value, { useGrouping: false }).format(value)
</script>

<template>
  <fieldset class="date">
    <legend class="field-label">
      {{ label }}
    </legend>
    <label class="check">
      <input
        :checked="!isSet"
        type="checkbox"
        @change="isSet = !($event.target as HTMLInputElement).checked"
      >
      {{ none }}
    </label>
    <div
      v-if="day"
      class="parts"
    >
      <select
        :value="day.day"
        :aria-label="`${label}: ${t('panel.date.day')}`"
        :aria-invalid="problem ? true : undefined"
        @change="set('day', $event)"
      >
        <option
          v-for="value in daysIn(day.year, day.month, calendar)"
          :key="value"
          :value="value"
        >
          {{ number(value) }}
        </option>
      </select>
      <select
        :value="day.month"
        :aria-label="`${label}: ${t('panel.date.month')}`"
        @change="set('month', $event)"
      >
        <option
          v-for="(name, index) in months"
          :key="name"
          :value="index + 1"
        >
          {{ name }}
        </option>
      </select>
      <select
        :value="day.year"
        :aria-label="`${label}: ${t('panel.date.year')}`"
        @change="set('year', $event)"
      >
        <option
          v-for="value in years"
          :key="value"
          :value="value"
        >
          {{ number(value) }}
        </option>
      </select>
    </div>
    <span
      v-if="problem"
      class="problem"
      role="alert"
    >{{ t(problem.key, problem.values) }}</span>
  </fieldset>
</template>

<style scoped>
.date { display: grid; gap: 0.25rem; margin: 0; padding: 0; border: 0; }
legend { padding: 0; }
.parts { display: grid; gap: 0.5rem; grid-template-columns: 2fr 3fr 2fr; }
</style>
