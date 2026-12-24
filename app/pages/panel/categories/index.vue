<script setup lang="ts">
import type { FlatCategory } from '~/composables/useCategories'
import type { DropPlace } from '~/composables/useDrag'

definePageMeta({ layout: 'panel', middleware: 'staff' })

const { t, pick } = useLanguage()
const operation = useOperation()
const can = useCan()
const { done, failed } = useToast()
const { flat, error, refresh, tree } = useCategories()
const { known, need } = useMediaItems()
const { busy, problem, act } = useAction()
useHead({ title: () => t('panel.categories.title') })
await refresh()
await need(flat.value.map(item => item.image))
watch(flat, list => need(list.map(item => item.image)))

const maxDepth = computed(() => tree.value?.maxDepth ?? 3)
const childrenOf = (parent: string | null) => flat.value.filter(item => item.parent === parent)

function moveTo(item: FlatCategory, parent: string | null, position: number) {
  const { ref: category, parent: oldParent, index } = item
  if (oldParent === parent && index === position) return
  return act(async () => {
    await operation('catalog.move-category', { category, parent, position })
    await refresh()
    done('panel.categories.moved', { name: pick(item.name) }, async () => {
      await operation('catalog.move-category', { category, parent: oldParent, position: index })
      await refresh()
    })
  })
}

const { dragging, start, dropAt } = useDrag({
  inside: true,
  onDrop(key: string, target: string, place: DropPlace) {
    const item = flat.value.find(({ ref }) => ref === key)
    const other = flat.value.find(({ ref }) => ref === target)
    if (!item || !other) return
    const parent = place === 'inside' ? other.ref : other.parent
    const depth = place === 'inside' ? other.depth + 1 : other.depth
    // Refused here with the same words as by the server, without the wait.
    if (other.path.includes(item.ref)) return failed(refusal('cycle'))
    if (depth + item.height - 1 > maxDepth.value) return failed(refusal('too_deep'))
    const siblings = childrenOf(parent).map(({ ref }) => ref)
    void moveTo(item, parent, place === 'inside' ? siblings.filter(ref => ref !== key).length : dropIndex(siblings, key, target, place))
  },
})
const refusal = (reason: string) => ({ data: { error: { code: 'invalid_input', message: '', details: { reason, maxDepth: maxDepth.value } } } })

const moving = shallowRef<FlatCategory | null>(null)
const parent = ref<string | null>(null)
const isMoving = computed({ get: () => moving.value !== null, set: value => void (value || (moving.value = null)) })
function askWhere(item: FlatCategory) {
  parent.value = item.parent
  moving.value = item
}
async function moveChosen() {
  const item = moving.value
  if (!item) return
  await moveTo(item, parent.value, childrenOf(parent.value).filter(({ ref }) => ref !== item.ref).length)
  if (!problem.value) moving.value = null
}
</script>

<template>
  <div class="stack-wide">
    <PanelHeader
      :title="t('panel.categories.title')"
      :text="t('panel.categories.intro')"
    >
      <NuxtLink
        v-if="can('catalog.write')"
        to="/panel/categories/new"
        class="button"
      >
        <PanelIcon name="plus" />{{ t('panel.categories.new') }}
      </NuxtLink>
    </PanelHeader>
    <FormError :message="isMoving ? null : problem" />
    <PanelFailed
      v-if="error || !tree"
      :error="error"
      @retry="refresh()"
    />
    <p
      v-else-if="!flat.length"
      class="card"
    >
      {{ t('panel.categories.none') }}
    </p>
    <ul
      v-else
      class="list card"
      data-drag-list
    >
      <li
        v-for="item in flat"
        :key="item.ref"
        class="branch"
        :style="{ paddingInlineStart: `${(item.depth - 1) * 1.25}rem` }"
        :data-drag-item="item.ref"
        :data-drop="dropAt(item.ref)"
        :data-dragging="dragging === item.ref || undefined"
      >
        <PanelDragHandle
          v-if="can('catalog.write')"
          @pointerdown="start(item.ref, $event)"
        />
        <NuxtLink
          :to="`/panel/categories/${item.ref}`"
          class="item name"
        >
          <PanelThumb :item="item.image ? known[item.image] : null" />
          <span class="item-text">
            <strong><bdi>{{ pick(item.name) }}</bdi></strong>
            <small>
              {{ t('panel.products.count', { count: item.products }) }}
              <span
                v-if="!item.visible"
                class="badge"
              >{{ t('panel.categories.hidden') }}</span>
            </small>
          </span>
        </NuxtLink>
        <span
          v-if="can('catalog.write')"
          class="actions"
        >
          <button
            class="button button-icon"
            type="button"
            :disabled="busy || item.index === 0"
            :aria-label="t('panel.move.up', { name: pick(item.name) })"
            @click="moveTo(item, item.parent, item.index - 1)"
          >
            <PanelIcon name="up" />
          </button>
          <button
            class="button button-icon"
            type="button"
            :disabled="busy || item.index === item.siblings - 1"
            :aria-label="t('panel.move.down', { name: pick(item.name) })"
            @click="moveTo(item, item.parent, item.index + 1)"
          >
            <PanelIcon name="down" />
          </button>
          <button
            class="button button-quiet"
            type="button"
            :disabled="busy"
            :aria-label="t('panel.categories.move.name', { name: pick(item.name) })"
            @click="askWhere(item)"
          >
            {{ t('panel.categories.move') }}
          </button>
        </span>
      </li>
    </ul>

    <PanelDialog
      v-model="isMoving"
      :title="t('panel.categories.move.name', { name: moving ? pick(moving.name) : '' })"
    >
      <form
        v-if="moving"
        class="stack"
        @submit.prevent="moveChosen"
      >
        <PanelField
          v-slot="{ field }"
          :label="t('panel.field.parent')"
          :hint="t('panel.categories.levels', { count: maxDepth })"
          :problem="problem"
        >
          <PanelCategoryInput
            v-model="parent"
            :field="field"
            :without="moving.ref"
            :max-depth="maxDepth - moving.height"
            :empty-label="t('panel.categories.top')"
          />
        </PanelField>
        <button
          class="button"
          :disabled="busy"
        >
          {{ t('panel.categories.move.confirm') }}
        </button>
      </form>
    </PanelDialog>
  </div>
</template>

<style scoped>
.branch { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0.25rem; }
.name { flex: 1 1 11rem; min-inline-size: 0; }
.actions { display: flex; align-items: center; margin-inline-start: auto; padding-block-end: 0.5rem; }
</style>
