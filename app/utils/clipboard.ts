/** Copies a text. The clipboard of the browser is missing on plain http, so there it is done as a person would: select and copy. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  }
  catch {
    const focused = document.activeElement
    const field = Object.assign(document.createElement('textarea'), { value: text, readOnly: true })
    field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0'
    // Inside an open dialog, since nothing outside it can be selected.
    ;(focused?.closest('dialog') ?? document.body).append(field)
    field.select()
    const isDone = document.execCommand('copy')
    field.remove()
    if (focused instanceof HTMLElement) focused.focus()
    return isDone
  }
}
