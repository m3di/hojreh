/**
 * Carries a product's photo from a list to its page and back with the View Transitions API. Only one element at a
 * time may have the name, so it is given to the photo that was clicked, and on the way back to the first match.
 */
const NAME = 'product-photo'
let last: string | null = null
let named: HTMLElement | null = null

export function carryPhoto(product: string, photo: HTMLElement): void {
  if (named) named.style.viewTransitionName = ''
  photo.style.viewTransitionName = NAME
  named = photo
  last = product
}

/** Called by each card that appears. */
export function returnPhoto(product: string, photo: HTMLElement): void {
  if (product !== last || !wentBack()) return
  carryPhoto(product, photo)
  last = null
}
