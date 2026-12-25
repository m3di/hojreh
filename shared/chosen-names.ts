/**
 * Records whose keys somebody chose, such as the options of a variant: `{ "options": { "color": "red" } }`. Such a key can
 * be `price`, `stock` or `token` and then says nothing about its value, so no rule for our own fields may apply to it.
 */
const RECORDS = ['variants.*.options']

/** Whether a place in a value is the given one. `*` stands for any one name, or a place in a list. */
export function isAt(path: readonly string[], pattern: string): boolean {
  const parts = pattern.split('.')
  return parts.length === path.length && parts.every((part, index) => part === '*' || part === path[index])
}

/** Whether the last name of a path was chosen by somebody. */
export const isChosenName = (path: readonly string[]) => RECORDS.some(record => isAt(path.slice(0, -1), record))
