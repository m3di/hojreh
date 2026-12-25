import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { allFields, readForm, readSections } from '../../app/forms/fields'
import type { Field, JsonSchema } from '../../app/forms/fields'
import en from '../../i18n/en/panel'
import fa from '../../i18n/fa/panel'
import { drivers } from '../../server/drivers/registry'
import { registry } from '../../server/operations'
import { PERMISSIONS, ROLES } from '../../shared/permissions'
import { settingsSchema } from '../../shared/settings'
import { themeJsonSchema } from '../../shared/theme/schema'

const has = (key: string) => Object.hasOwn(fa, key) && Object.hasOwn(en, key)
const root = join(import.meta.dirname, '../..')
const sourceIn = (folder: string) => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
  .filter(file => /\.(?:ts|vue)$/.test(file)).map(file => readFileSync(join(root, folder, file), 'utf8')).join('\n')

/** Texts the panel looks up by a name that comes from the server. A missing one would show that name to a shop owner. */
describe('the panel has a text for', () => {
  it('every reason the server gives', () => {
    const source = sourceIn('server') + sourceIn('shared')
    const reasons = new Set([
      ...[...source.matchAll(/\breason: '([a-z_]+)'/g)].map(match => match[1]!),
      ...[...source.matchAll(/\brefuse\([^\n]*, '([a-z_]+)'\)/g)].map(match => match[1]!),
    ])
    expect(reasons.size).toBeGreaterThan(30)
    // Who the server acts as, or why something ended, for the audit log. The page for connecting an app has its own texts for a wrong request.
    const internal = ['setup', 'alerts', 'redirect_mismatch', 'request_invalid', 'resource_mismatch']
    expect([...reasons].filter(reason => !internal.includes(reason) && !has(`errors.reason.${reason}`))).toEqual([])
  })

  it('every kind of change, which the list of activity names', () => {
    const names = [...registry.all().filter(({ kind }) => kind === 'write').map(({ name }) => name), 'session.create', 'connections.create']
    expect(names.filter(name => !has(`panel.operation.${name}`))).toEqual([])
  })

  it('every permission and role', () => {
    // An agent can never be given this one.
    expect(PERMISSIONS.filter(name => name !== 'mcp.connect' && !has(`panel.scope.${name}`))).toEqual([])
    expect(ROLES.filter(name => !has(`panel.role.${name}`) || !has(`panel.role.${name}.text`))).toEqual([])
  })

  it('the alerts that go on when an account is closed, where it is closed and where they are ended', () => {
    const source = (file: string) => readFileSync(join(root, 'app/pages/panel', file), 'utf8')
    expect(source('staff.vue')).toMatch(/lines: \[[^\]]*'panel\.staff\.disable\.alerts'/)
    expect(source('alerts.vue')).toContain('panel.alerts.people.staff')
  })

  it('every section', () => {
    const types = readSections(themeJsonSchema('sections') as JsonSchema).map(({ type }) => type)
    expect(types.filter(type => !has(`panel.section.${type}`) || !has(`panel.section.${type}.text`))).toEqual([])
  })

  it('every field and choice of the theme, the sections, the settings and the drivers', () => {
    const schema = (value: z.ZodType) => readForm(z.toJSONSchema(value, { io: 'input', unrepresentable: 'any' }) as JsonSchema)
    const forms: [string, Field][] = [
      ['style', readForm(themeJsonSchema('style') as JsonSchema)],
      ['variants', readForm(themeJsonSchema('variants') as JsonSchema)],
      ['settings', schema(settingsSchema)],
      ...readSections(themeJsonSchema('sections') as JsonSchema).map(({ type, settings }): [string, Field] => [`section.${type}`, settings]),
      ...drivers.map((driver): [string, Field] => [`driver.${driver.kind}.${driver.id}`, schema(driver.settings)]),
    ]
    const missing = forms.flatMap(([scope, form]) => allFields(form).flatMap((field) => {
      if (field.kind === 'fixed') return []
      const label = [`panel.field.${scope}.${field.path}`, `panel.field.${field.key}`].some(has) ? [] : [`field ${scope}.${field.path}`]
      const options = field.kind === 'choice' || field.kind === 'choices' ? field.options : field.kind === 'variant' ? field.cases.map(({ value }) => value) : []
      // Languages are written in their own names.
      const unnamed = options.filter(value => !/^[a-z]{2}$/.test(value) && ![`panel.option.${field.key}.${value}`, `panel.option.${value}`].some(has))
      return [...label, ...unnamed.map(value => `option ${field.key}.${value}`)]
    }))
    expect([...new Set(missing)]).toEqual([])
  })
})
