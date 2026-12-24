<script setup lang="ts">
import type { OperationInput } from '~~/server/operations'
import type { MediaItem } from '~/composables/useUploads'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick } = useLanguage()
const route = useRoute()
const router = useRouter()
const operation = useOperation()
const can = useCan()
const { remember } = useMediaItems()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.media.title') })

const text = (name: string) => typeof route.query[name] === 'string' ? route.query[name] : ''
const filters = computed<OperationInput<'media.list'>>(() => ({
  kind: (['image', 'video'] as const).find(kind => kind === text('kind')),
  name: text('q') || undefined,
  missingAlt: text('alt') === 'missing' || undefined,
}))
const isFiltered = computed(() => Object.values(filters.value).some(Boolean))
const set = (name: string, value: string) => router.replace({ query: { ...route.query, [name]: value || undefined } })
const query = ref(text('q'))

const { data, error, refresh } = await useAsyncData('panel-media', () => operation('media.list', { ...filters.value, limit: 40 }), { watch: [filters], deep: false })
const items = shallowRef<MediaItem[]>(data.value?.items ?? [])
const next = ref(data.value?.next ?? null)
watch(data, (value) => {
  items.value = value?.items ?? []
  next.value = value?.next ?? null
})
const more = () => act(async () => {
  const page = await operation('media.list', { ...filters.value, before: next.value!, limit: 40 })
  items.value = [...items.value, ...page.items]
  next.value = page.next
})
const nameOf = (item: MediaItem) => item.name || pick(item.alt) || item.ref

const added = (item: MediaItem) => {
  remember([item])
  if (!items.value.some(({ ref }) => ref === item.ref)) items.value = [item, ...items.value]
}
const changed = (item: MediaItem) => {
  remember([item])
  items.value = items.value.map(other => other.ref === item.ref ? item : other)
}
const removed = (ref: string) => void (items.value = items.value.filter(item => item.ref !== ref))

/** The open item is in the address, so that other pages can lead to it. */
const opened = computed(() => /^M-\d+$/.test(text('item')) ? text('item') : null)
const isOpen = computed({ get: () => opened.value !== null, set: value => void (value || set('item', '')) })
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.media.title')"
      :text="t('panel.media.intro')"
    />
    <PanelUploader
      v-if="can('media.write')"
      @added="added"
    />
    <div class="stack">
      <form
        class="row"
        role="search"
        @submit.prevent="set('q', query.trim())"
      >
        <input
          v-model="query"
          class="grow"
          type="search"
          maxlength="120"
          :aria-label="t('panel.media.search')"
          :placeholder="t('panel.media.search')"
          @search="set('q', query.trim())"
        >
        <button class="button button-quiet">
          <PanelIcon name="search" />{{ t('panel.search') }}
        </button>
      </form>
      <div class="row">
        <label class="filter">
          <span class="visually-hidden">{{ t('panel.media.kind') }}</span>
          <select
            :value="filters.kind ?? ''"
            @change="set('kind', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ t('panel.media.kind.all') }}</option>
            <option value="image">{{ t('panel.media.kind.image') }}</option>
            <option value="video">{{ t('panel.media.kind.video') }}</option>
          </select>
        </label>
        <label class="check">
          <input
            type="checkbox"
            :checked="filters.missingAlt"
            @change="set('alt', filters.missingAlt ? '' : 'missing')"
          >
          {{ t('panel.media.missingAlt') }}
        </label>
      </div>
    </div>

    <PanelFailed
      v-if="error || !data"
      :error="error"
      @retry="refresh()"
    />
    <template v-else>
      <p
        v-if="!items.length"
        class="card"
      >
        {{ t(isFiltered ? 'panel.media.none' : 'panel.media.empty.library') }}
      </p>
      <ul class="library">
        <li
          v-for="item in items"
          :key="item.ref"
        >
          <button
            type="button"
            class="open"
            @click="set('item', item.ref)"
          >
            <PanelThumb
              :item="item"
              size="fill"
            />
            <small class="name"><bdi>{{ nameOf(item) }}</bdi></small>
            <small
              v-if="!pick(item.alt)"
              class="muted"
            >{{ t('panel.media.noAlt') }}</small>
          </button>
        </li>
      </ul>
      <FormError :message="problem" />
      <button
        v-if="next"
        class="button button-quiet"
        type="button"
        :disabled="busy"
        @click="more"
      >
        {{ t('panel.more') }}
      </button>
    </template>
    <PanelMediaDialog
      v-if="opened"
      :key="opened"
      v-model="isOpen"
      :media="opened"
      @changed="changed"
      @removed="removed"
    />
  </div>
</template>

<style scoped>
.library { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: 1rem 0.75rem; margin: 0; padding: 0; list-style: none; }
.open { display: grid; gap: 0.25rem; inline-size: 100%; min-inline-size: 0; padding: 0; border: 0; border-radius: 10px; background: none; color: inherit; text-align: start; cursor: pointer; }
.open small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.filter { flex: 0 1 12rem; }
</style>
