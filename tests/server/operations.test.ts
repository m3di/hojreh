import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../server/db/client'
import { auditLog, settings, staff } from '../../server/db/schema'
import { VISITOR } from '../../server/operations/actor'
import type { RunOperation } from '../../server/operations/runner'
import { getSettings, updateSettings } from '../../server/operations/settings'
import { createStaff } from '../../server/operations/staff'
import { getPage, getShop } from '../../server/operations/storefront'
import { getThemeDraft, listThemeVersions, publishTheme, restoreTheme, updateThemeDraft } from '../../server/operations/theme'
import { EDITOR, MANAGER, mcpActor, OWNER, testDatabase } from '../support/database'

vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)

let pool: pg.Pool
let db: Database
let run: RunOperation
let owner = OWNER

beforeAll(async () => {
  ({ pool, db, run } = await testDatabase())
  // Published versions refer to a real staff row.
  const [row] = await db.insert(staff).values({ name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' }).returning()
  owner = { type: 'staff', staffId: row!.id, name: 'Owner', role: 'owner' }
})
afterAll(() => pool.end())

describe('settings', () => {
  it('starts with defaults and changes only what is sent', async () => {
    expect(await run(getSettings, {}, EDITOR)).toMatchObject({ revision: 0, doc: { languages: { default: 'fa' } } })
    const saved = await run(updateSettings, { patch: { name: { en: 'Corner shop' } }, expectedRevision: 0 }, MANAGER)
    expect(saved).toMatchObject({ revision: 1, doc: { name: { fa: 'حجره', en: 'Corner shop' }, calendar: 'jalali' } })
    expect(await run(getSettings, {}, EDITOR)).toEqual(saved)
  })

  it('refuses a stale revision and an invalid result', async () => {
    await expect(run(updateSettings, { patch: {}, expectedRevision: 0 }, MANAGER)).rejects.toMatchObject({ code: 'conflict' })
    for (const patch of [{ timeZone: 'Mars/Base' }, { languages: { enabled: ['en'] } }, { unknown: 1 }, { name: { fa: null, en: null } }]) {
      await expect(run(updateSettings, { patch }, MANAGER)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    expect((await run(getSettings, {}, EDITOR)).revision).toBe(1)
  })

  it('reads settings of a newer release without changing them, and keeps them in the audit log', async () => {
    const [before] = await db.select().from(settings)
    const newer = { ...before!.doc as object, schemaVersion: 2, loyalty: { points: 5 } }
    await db.update(settings).set({ doc: newer })
    expect((await run(getSettings, {}, EDITOR)).doc).toMatchObject({ schemaVersion: 1, name: { en: 'Corner shop' } })
    await run(getShop, {}, VISITOR)
    expect((await db.select().from(settings))[0]!.doc).toEqual(newer)

    await run(updateSettings, { patch: {} }, MANAGER)
    const rows = await db.select().from(auditLog).where(eq(auditLog.target, 'settings')).orderBy(auditLog.id)
    expect(rows.at(-1)!.before).toEqual(newer)
  })

  it('keeps every one of many changes made at once', async () => {
    const { revision } = await run(getSettings, {}, EDITOR)
    await Promise.all(Array.from({ length: 5 }, () => run(updateSettings, { patch: { calendar: 'gregorian' } }, MANAGER)))
    expect((await run(getSettings, {}, EDITOR)).revision).toBe(revision + 5)
  })
})

describe('theme', () => {
  const brandOf = async () => (await run(getShop, {}, VISITOR)).style.palette.brand

  it('shows visitors a change only after it is published', async () => {
    const before = await brandOf()
    const draft = await run(updateThemeDraft, { patch: { style: { palette: { brand: '#FFD400' } } } }, EDITOR)
    expect(draft).toMatchObject({ revision: 1, theme: { style: { palette: { brand: '#ffd400' } } } })
    expect(draft.colorAdjustments).toContainEqual(expect.objectContaining({ role: 'primary-text', mode: 'light' }))
    expect(await brandOf()).toBe(before)

    await expect(run(publishTheme, {}, EDITOR)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(run(publishTheme, {}, mcpActor(new Set(['theme.publish'])))).rejects.toMatchObject({ code: 'approval_required' })
    await expect(run(publishTheme, { expectedRevision: 0 }, owner)).rejects.toMatchObject({ code: 'conflict' })
    expect(await run(publishTheme, { expectedRevision: 1 }, owner)).toEqual({ version: 1 })
    expect(await brandOf()).toBe('#ffd400')
  })

  it('restores a version into the draft, which can be published again', async () => {
    await run(updateThemeDraft, { patch: { style: { palette: { brand: '#0000ff' } } } }, owner)
    await run(publishTheme, { note: 'blue' }, owner)
    const draft = await run(restoreTheme, { version: 1 }, owner)
    expect(draft.theme.style.palette.brand).toBe('#ffd400')
    expect(await brandOf()).toBe('#0000ff')
    await run(publishTheme, {}, owner)
    expect(await brandOf()).toBe('#ffd400')
    expect((await run(listThemeVersions, {}, EDITOR)).map(item => [item.version, item.note])).toEqual([[3, null], [2, 'blue'], [1, null]])
    await expect(run(restoreTheme, { version: 99 }, owner)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('gives each of several publishes its own version', async () => {
    const versions = await Promise.all(Array.from({ length: 4 }, () => run(publishTheme, {}, owner)))
    expect(versions.map(item => item.version).sort()).toEqual([4, 5, 6, 7])
  })

  it('returns a key to its default with null, and does not show hidden sections', async () => {
    const sections = [
      { id: 'about', type: 'rich-text', settings: { heading: { en: 'About' } } },
      { id: 'later', type: 'rich-text', hidden: true, settings: {} },
    ]
    const { theme } = await run(updateThemeDraft, { patch: { style: { palette: null }, composition: { home: { sections } } } }, owner)
    expect(theme.style.palette.brand).toBe('#1a6b5c')
    await run(publishTheme, {}, owner)
    expect((await run(getPage, { page: 'home' }, VISITOR)).sections.map(section => section.id)).toEqual(['about'])
  })

  it('records the draft before and after', async () => {
    await run(updateThemeDraft, { patch: { style: { radius: 'none' } } }, owner)
    const rows = await db.select().from(auditLog).where(eq(auditLog.target, 'theme/draft'))
    expect(rows.at(-1)).toMatchObject({ before: { style: { radius: 'medium' } }, after: { style: { radius: 'none' } } })
    expect((await run(getThemeDraft, {}, EDITOR)).theme.style.radius).toBe('none')
  })
})

describe('staff', () => {
  const input = { name: 'Sam', email: 'Sam@Example.com', password: 'correct horse battery', role: 'editor' }

  it('is created by the owner only, and leaves no password behind', async () => {
    await expect(run(createStaff, input, MANAGER)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(run(createStaff, input, mcpActor(new Set(['staff.manage'])))).rejects.toMatchObject({ code: 'not_available' })
    const created = await run(createStaff, input, owner)
    expect(created).toMatchObject({ name: 'Sam', email: 'sam@example.com', role: 'editor' })

    const rows = JSON.stringify(await db.select().from(auditLog).where(eq(auditLog.operation, 'staff.create')))
    expect(rows).toContain('sam@example.com')
    expect(rows).not.toContain('correct horse')
    expect(rows).not.toContain('scrypt')
  })

  it('refuses a second account for one email in any letter case', async () => {
    await expect(run(createStaff, { ...input, email: 'SAM@example.com' }, owner)).rejects.toMatchObject({ code: 'conflict' })
  })
})
