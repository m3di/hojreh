export type DropPlace = 'before' | 'after' | 'inside'

/**
 * Dragging by a handle, with a mouse, a pen or a finger. Items carry `data-drag-item` with their key, inside one element
 * with `data-drag-list`. Everything it does can also be done with buttons, which is how the keyboard does it.
 */
export function useDrag(options: {
  /** `grid` for items that stand beside each other. */
  layout?: 'list' | 'grid'
  /** Whether an item can be dropped into another. */
  inside?: boolean
  onDrop(key: string, target: string, place: DropPlace): void
}) {
  const dragging = ref<string | null>(null)
  const over = ref<{ key: string, place: DropPlace } | null>(null)

  function placeIn(element: HTMLElement, event: PointerEvent): DropPlace {
    const box = element.getBoundingClientRect()
    if (options.layout === 'grid') {
      const first = event.clientX < box.x + box.width / 2
      return first === (getComputedStyle(element).direction === 'ltr') ? 'before' : 'after'
    }
    const part = (event.clientY - box.y) / box.height
    if (options.inside && part > 0.3 && part < 0.7) return 'inside'
    return part < 0.5 ? 'before' : 'after'
  }

  function start(key: string, down: PointerEvent) {
    if (down.button !== 0) return
    const handle = down.currentTarget as HTMLElement
    const list = handle.closest('[data-drag-list]')
    if (!list) return
    down.preventDefault()
    handle.setPointerCapture(down.pointerId)
    dragging.value = key

    const move = (event: PointerEvent) => {
      const EDGE = 80
      if (event.clientY < EDGE) window.scrollBy(0, -12)
      else if (event.clientY > window.innerHeight - EDGE) window.scrollBy(0, 12)
      let target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-drag-item]')
      // Items may hold lists of their own, whose items are none of this one's.
      while (target && target.closest('[data-drag-list]') !== list) target = target.parentElement?.closest<HTMLElement>('[data-drag-item]')
      const found = target?.dataset.dragItem
      over.value = target && found && found !== key ? { key: found, place: placeIn(target, event) } : null
    }
    const stop = (event: PointerEvent) => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      const target = over.value
      dragging.value = null
      over.value = null
      if (event.type === 'pointerup' && target) options.onDrop(key, target.key, target.place)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  return {
    dragging,
    start,
    /** For the item's `data-drop`, which the panel's styles draw as a line or a frame. */
    dropAt: (key: string) => over.value?.key === key ? over.value.place : undefined,
  }
}

/** Where an item ends up in a list when it is dropped before or after another. */
export function dropIndex(keys: string[], key: string, target: string, place: DropPlace): number {
  const rest = keys.filter(item => item !== key)
  return rest.indexOf(target) + (place === 'after' ? 1 : 0)
}
