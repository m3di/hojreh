<script setup lang="ts">
import { categoryPath } from '#shared/paths'
import type { MenuItem } from '~/composables/useStorefront'

/** One level of the category menu, with the levels below it folded in. */
const props = defineProps<{ items: MenuItem[], open: string[], level?: number }>()
const { t, language } = useLanguage()
const id = useId()
const unfolded = ref(new Set(props.open))
watch(() => props.open, (path) => { unfolded.value = new Set([...unfolded.value, ...path]) })

function toggle(ref: string) {
  const next = new Set(unfolded.value)
  if (!next.delete(ref)) next.add(ref)
  unfolded.value = next
}
</script>

<template>
  <ul class="plain-list">
    <li
      v-for="item in items"
      :key="item.ref"
    >
      <div class="node">
        <ShopLink
          :to="categoryPath(language, item.slug)"
          :data="`categories/${encodeURIComponent(item.slug)}`"
        >
          <span
            v-if="!level"
            class="thumb"
          >
            <img
              v-if="item.thumb"
              :src="item.thumb"
              alt=""
              width="40"
              height="40"
              loading="lazy"
              decoding="async"
              :style="{ objectPosition: focusPosition(item.focus) }"
            >
          </span>
          <span>{{ item.name }}</span>
        </ShopLink>
        <button
          v-if="item.children.length"
          class="icon-button"
          type="button"
          :aria-expanded="unfolded.has(item.ref)"
          :aria-controls="`${id}-${item.ref}`"
          :aria-label="t('shop.menu.below', { name: item.name })"
          @click="toggle(item.ref)"
        >
          <ShopIcon name="down" />
        </button>
      </div>
      <div
        v-if="item.children.length"
        v-show="unfolded.has(item.ref)"
        :id="`${id}-${item.ref}`"
        class="below"
      >
        <CategoryBranch
          :items="item.children"
          :open="open"
          :level="(level ?? 0) + 1"
        />
      </div>
    </li>
  </ul>
</template>

<style scoped>
.node { display: flex; align-items: center; gap: 0.25rem; }
.node a {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-block-size: 48px;
  padding-inline: 0.5rem;
  border-radius: var(--radius);
  color: var(--color-text);
  text-decoration: none;
}
.node a[aria-current] { background: var(--color-surface-sunken); font-weight: 700; }
.node a:active { background: var(--color-surface-sunken); }
@media (hover: hover) { .node a:hover { background: var(--color-surface-sunken); } }
.thumb { flex: none; inline-size: 40px; block-size: 40px; overflow: hidden; border-radius: var(--radius); background: var(--color-surface-sunken); }
.thumb img { inline-size: 100%; block-size: 100%; object-fit: cover; }
.icon-button .icon { transition: transform 180ms; }
.icon-button[aria-expanded='true'] .icon { transform: rotate(180deg); }
.below { margin-inline-start: 1.25rem; padding-inline-start: 0.5rem; border-inline-start: 2px solid var(--color-border); }
</style>
