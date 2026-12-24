<script setup lang="ts">
import type { DropPlace } from '~/composables/useDrag'
import type { Translated } from '#shared/translated'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick } = useLanguage()
const operation = useOperation()
const can = useCan()
const text = useFieldText()
const { done } = useToast()
const { changed, forms: loadForms } = useDraft()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.theme.home') })

const { data: forms, error: formsError, refresh: refreshForms } = await loadForms()
const { data: draft, error, refresh } = await useAsyncData('panel-theme-draft', () => operation('theme.get-draft', {}), { deep: false })
const sections = computed(() => draft.value?.theme.composition.home.sections ?? [])
type Section = typeof sections.value[number]
const ids = computed(() => sections.value.map(item => item.id))

/** The name of its kind, and the first text in it, which is what tells two of a kind apart. */
const nameOf = (section: Section) => text.section(section.type)
function headingOf(section: Section): string {
  const found = Object.values(section.settings).find(value => typeof value === 'object' && value !== null && !Array.isArray(value) && ('fa' in value || 'en' in value))
  return found ? pick(found as Translated).slice(0, 80) : ''
}

/** Every change here can be undone by putting the list back as it was. */
const change = (work: () => Promise<{ revision: number }>, message: 'moved' | 'removed' | 'hidden' | 'shown', section: Section) => act(async () => {
  const before = sections.value
  const { revision } = await work()
  await Promise.all([refresh(), changed()])
  done(`panel.theme.section.${message}`, { name: nameOf(section) }, async () => {
    await operation('theme.update-draft', { patch: { composition: { home: { sections: before } } }, expectedRevision: revision })
    await Promise.all([refresh(), changed()])
  })
})
const at = (section: Section) => `home/${section.id}`
function move(section: Section, by: -1 | 1) {
  const other = sections.value[ids.value.indexOf(section.id) + by]
  if (!other) return
  return change(() => operation('theme.move-section', { reference: at(section), [by < 0 ? 'before' : 'after']: other.id }), 'moved', section)
}
const remove = (section: Section) => change(() => operation('theme.remove-section', { reference: at(section) }), 'removed', section)
const flip = (section: Section) => change(() => operation('theme.update-section', { reference: at(section), hidden: !section.hidden }), section.hidden ? 'shown' : 'hidden', section)

const { dragging, start, dropAt } = useDrag({
  onDrop(key: string, target: string, place: DropPlace) {
    const section = sections.value.find(item => item.id === key)
    const index = ids.value.indexOf(key)
    // Dropped where it already is.
    if (!section || dropIndex(ids.value, key, target, place) === index) return
    void change(() => operation('theme.move-section', { reference: at(section), [place === 'before' ? 'before' : 'after']: target }), 'moved', section)
  },
})
const adding = ref(false)
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.theme.home')"
      :text="t('panel.theme.home.intro')"
    >
      <button
        v-if="can('theme.write')"
        class="button"
        type="button"
        @click="adding = true"
      >
        <PanelIcon name="plus" />{{ t('panel.theme.section.add') }}
      </button>
    </PanelHeader>
    <PanelThemeTabs />
    <FormError :message="problem" />
    <PanelFailed
      v-if="!draft || !forms"
      :error="error ?? formsError"
      @retry="refreshForms().then(() => refresh())"
    />
    <section
      v-else
      class="card"
    >
      <p v-if="!sections.length">
        {{ t('panel.theme.section.none') }}
      </p>
      <ol
        class="list"
        data-drag-list
      >
        <li
          v-for="(section, index) in sections"
          :key="section.id"
          class="section"
          :data-drag-item="section.id"
          :data-drop="dropAt(section.id)"
          :data-dragging="dragging === section.id || undefined"
        >
          <PanelDragHandle
            v-if="can('theme.write')"
            @pointerdown="start(section.id, $event)"
          />
          <NuxtLink
            :to="`/panel/theme/home/${section.id}`"
            class="item-text link"
          >
            <strong>{{ nameOf(section) }}</strong>
            {{ ' ' }}<span
              v-if="section.hidden"
              class="badge"
            >{{ t('panel.theme.section.isHidden') }}</span>
            <small><bdi>{{ headingOf(section) || t('panel.theme.section.noHeading') }}</bdi></small>
          </NuxtLink>
          <span
            v-if="can('theme.write')"
            class="actions"
          >
            <button
              class="button button-icon"
              type="button"
              :disabled="busy || index === 0"
              :aria-label="t('panel.move.up', { name: nameOf(section) })"
              @click="move(section, -1)"
            >
              <PanelIcon name="up" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :disabled="busy || index === sections.length - 1"
              :aria-label="t('panel.move.down', { name: nameOf(section) })"
              @click="move(section, 1)"
            >
              <PanelIcon name="down" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :disabled="busy"
              :aria-label="t(section.hidden ? 'panel.theme.section.show' : 'panel.theme.section.hide', { name: nameOf(section) })"
              @click="flip(section)"
            >
              <PanelIcon :name="section.hidden ? 'hidden' : 'view'" />
            </button>
            <button
              class="button button-icon"
              type="button"
              :disabled="busy"
              :aria-label="t('panel.remove.name', { name: nameOf(section) })"
              @click="remove(section)"
            >
              <PanelIcon name="trash" />
            </button>
          </span>
        </li>
      </ol>
    </section>

    <PanelDialog
      v-model="adding"
      wide
      :title="t('panel.theme.section.add')"
    >
      <ul class="types">
        <li
          v-for="item in forms?.sections"
          :key="item.type"
        >
          <NuxtLink
            :to="{ path: '/panel/theme/home/new', query: { type: item.type } }"
            class="card type"
          >
            <strong>{{ text.section(item.type) }}</strong>
            <small class="muted">{{ text.sectionText(item.type, item.description) }}</small>
          </NuxtLink>
        </li>
      </ul>
    </PanelDialog>
  </div>
</template>

<style scoped>
.panel .section { display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.5rem; padding-block: 0.5rem; }
.panel .link { flex-basis: 10rem; color: inherit; text-decoration: none; }
.actions { display: flex; margin-inline-start: auto; }
.types { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
.panel .type { gap: 0.25rem; block-size: 100%; align-content: start; color: inherit; text-decoration: none; }
</style>
