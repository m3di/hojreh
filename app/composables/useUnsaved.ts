/** Asks before leaving a page whose changes are not saved: also when the tab is closed. */
export function useUnsaved(dirty: () => boolean) {
  const { confirm } = useConfirm()
  const mayLeave = () => !dirty() || confirm({
    title: { key: 'panel.unsaved.title' },
    lines: [{ key: 'panel.unsaved.text' }],
    confirm: 'panel.unsaved.leave',
    cancel: 'panel.unsaved.stay',
    danger: true,
  })
  onBeforeRouteLeave(mayLeave)
  // From one product to another it is the same page to the router.
  onBeforeRouteUpdate((to, from) => to.path === from.path || mayLeave())
  const warn = (event: BeforeUnloadEvent) => { if (dirty()) event.preventDefault() }
  onMounted(() => window.addEventListener('beforeunload', warn))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', warn))
}
