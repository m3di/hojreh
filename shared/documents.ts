import type { z } from 'zod'

type Raw = Record<string, unknown>

/**
 * A JSON document stored whole, such as the theme or the settings. It carries `schemaVersion` and is
 * migrated when read, so no database migration is needed to change its shape.
 *
 * Adding a key with a default needs no new version. Renaming, removing or changing one does: raise
 * `version` and add the step that turns the previous version into the new one.
 */
export interface DocumentDefinition<Schema extends z.ZodType> {
  name: string
  version: number
  schema: Schema
  /** `migrations[n]` turns a version `n` document into version `n + 1`. */
  migrations: Record<number, (doc: Raw) => Raw>
}

/**
 * Reads a stored document of any version. Undefined gives the defaults. A document this release cannot
 * fully read still gives a usable result: the parts it rejects return to their defaults. Reading never
 * changes what is stored, so the release that wrote it finds everything again.
 */
export function readDocument<Schema extends z.ZodType>(
  definition: DocumentDefinition<Schema>,
  stored: unknown,
): z.output<Schema> {
  const { version, schema, migrations, name } = definition
  if (!isObject(stored)) return schema.parse({ schemaVersion: version })
  let doc: Raw = { ...stored }

  // A higher version was written by a newer release that was rolled back.
  const writtenBy = Number(doc.schemaVersion)
  for (let from = writtenBy >= 1 ? Math.floor(writtenBy) : version; from < version; from++) {
    const migrate = migrations[from]
    if (!migrate) throw new Error(`No migration for ${name} from version ${from}`)
    doc = migrate(doc)
  }
  doc = { ...doc, schemaVersion: version }

  const parsed = schema.safeParse(doc)
  return parsed.success ? parsed.data : repair(schema, doc)
}

/**
 * Removes what a schema rejects until the rest is valid. Every round deletes at least one value, so it
 * ends. When nothing more can be deleted, the whole document returns to its defaults.
 */
function repair<Schema extends z.ZodType>(schema: Schema, stored: Raw): z.output<Schema> {
  const doc = structuredClone(stored)
  for (;;) {
    const parsed = schema.safeParse(doc)
    if (parsed.success) return parsed.data
    const deleted: string[][] = []
    let listChanged = false
    for (const issue of parsed.error.issues) {
      const paths = issue.code === 'unrecognized_keys' ? issue.keys.map(key => [...issue.path, key]) : [issue.path]
      for (const path of paths.map(steps => steps.map(String))) {
        // Already gone with an earlier issue: climbing from here would take a healthy parent.
        if (deleted.some(gone => gone.every((step, index) => path[index] === step))) continue
        const gone = removeAt(doc, path)
        if (gone) deleted.push(gone.path)
        listChanged ||= gone?.fromList ?? false
      }
      // Later items moved up, so the other issues' paths are out of date.
      if (listChanged) break
    }
    if (!deleted.length) return schema.parse({ schemaVersion: stored.schemaVersion })
  }
}

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Deletes a value, or the nearest thing around it when it is not there: a required key may be missing.
 * Returns what was deleted, or null when only the whole document is left.
 */
function removeAt(doc: Raw, path: string[]): { path: string[], fromList: boolean } | null {
  const key = path.at(-1)
  if (key === undefined) return null
  let parent: unknown = doc
  for (const step of path.slice(0, -1)) {
    parent = Object.hasOwn(Object(parent), step) ? (parent as Raw)[step] : undefined
  }
  if (Array.isArray(parent) && Number(key) < parent.length) {
    parent.splice(Number(key), 1)
    return { path, fromList: true }
  }
  if (isObject(parent) && Object.hasOwn(parent, key)) {
    Reflect.deleteProperty(parent, key)
    return { path, fromList: false }
  }
  return removeAt(doc, path.slice(0, -1))
}
