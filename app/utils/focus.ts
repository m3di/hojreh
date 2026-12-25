/** The point of a photo that a crop keeps, as CSS. Its x counts from the same edge in every language: a photo is not mirrored. */
export const focusPosition = (focus?: { x: number, y: number } | null) => focus ? `${focus.x}% ${focus.y}%` : undefined
