/** `1.2.3` or `1.2.3-rc.1`, without a leading `v`. */
export const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Z-]+(?:\.[0-9A-Z-]+)*))?$/i

export const isPrerelease = (version: string) => version.includes('-')

/** The part that changes with new features: `1.2` in `1.2.3`. */
export const minorOf = (version: string) => version.split('.').slice(0, 2).join('.')

/** Negative when `a` is older than `b`, by the rules of Semantic Versioning. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [VERSION.exec(a), VERSION.exec(b)]
  if (!left || !right) throw new RangeError('Not a version')
  for (const part of [1, 2, 3]) {
    const difference = Number(left[part]) - Number(right[part])
    if (difference) return difference
  }
  const [mine, theirs] = [left[4]?.split('.'), right[4]?.split('.')]
  // A release is newer than its own release candidates.
  if (!mine || !theirs) return Number(!mine) - Number(!theirs)
  for (let index = 0; index < Math.max(mine.length, theirs.length); index++) {
    const [one, other] = [mine[index], theirs[index]]
    if (one === undefined || other === undefined) return one === undefined ? -1 : 1
    if (one === other) continue
    const numeric = [one, other].map(part => /^\d+$/.test(part))
    if (numeric[0] && numeric[1]) return Number(one) - Number(other)
    if (numeric[0] !== numeric[1]) return numeric[0] ? -1 : 1
    return one < other ? -1 : 1
  }
  return 0
}
