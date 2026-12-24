type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
const isTick = (field: Field): field is HTMLInputElement => field instanceof HTMLInputElement && ['checkbox', 'radio'].includes(field.type)

function isChanged(field: Field): boolean {
  if (field instanceof HTMLSelectElement) return field.selectedIndex !== Math.max(0, [...field.options].findIndex(option => option.defaultSelected))
  return isTick(field) ? field.checked !== field.defaultChecked : field.value !== field.defaultValue
}

/**
 * On a slow connection people type before the scripts are there, and taking over the page puts its fields back to what the
 * server sent. This remembers what was typed until then and hands it to the page, as if it were typed now.
 */
export default defineNuxtPlugin((nuxtApp) => {
  if (!nuxtApp.isHydrating) return
  const typed = new Map<Field, string | boolean>()
  const note = (field: Field) => {
    if (field.type !== 'file') typed.set(field, isTick(field) ? field.checked : field.value)
  }
  const listen = ({ target }: Event) => { if (isField(target)) note(target) }
  document.querySelectorAll<Field>('input, textarea, select').forEach(field => isChanged(field) && note(field))
  document.addEventListener('input', listen, true)

  nuxtApp.hooks.hookOnce('app:suspense:resolve', async () => {
    document.removeEventListener('input', listen, true)
    await nextTick()
    for (const [field, value] of typed) {
      if (!field.isConnected) continue
      if (typeof value === 'boolean') (field as HTMLInputElement).checked = value
      else field.value = value
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }
  })
})
