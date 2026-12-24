import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PERMISSIONS } from '../../shared/permissions'
import { themeJsonSchema } from '../../shared/theme/schema'
import { compactSchema, lightAnswer, shareParts } from '../../server/mcp/compact'
import { describeTool } from '../../server/mcp/endpoint'
import { registry } from '../../server/operations'
import { activateRegistry } from '../../server/operations/registry'

vi.mock('../../server/runtime', () => ({}))
activateRegistry(registry)

const tools = registry.forMcp({ type: 'mcp', connectionId: 'c', client: '', staffId: '', name: '', role: 'owner', scopes: new Set(PERMISSIONS) }).map(describeTool)
const patchOf = (name: string) => (tools.find(tool => tool.name === name)!.inputSchema.properties as Record<string, { properties?: Record<string, unknown>, description: string }>).patch!
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

describe('schemas for agents', () => {
  it('lose only what says nothing, also around fields named like keywords', () => {
    const schema = z.strictObject({
      default: z.int().default(3), maximum: z.int().max(5).optional(), texts: z.partialRecord(z.enum(['fa', 'en']), z.string().max(9).nullable()).default({}),
      kind: z.enum(['a', 'b']).nullable().describe('Which'), either: z.union([z.string(), z.int()]),
    })
    expect(compactSchema(z.toJSONSchema(schema, { io: 'input' }))).toEqual({
      type: 'object',
      properties: {
        default: { type: 'integer', default: 3 },
        maximum: { type: 'integer', maximum: 5 },
        texts: { type: 'object', propertyNames: { enum: ['fa', 'en'] }, additionalProperties: { type: ['string', 'null'], maxLength: 9 } },
        kind: { type: ['string', 'null'], enum: ['a', 'b', null], description: 'Which' },
        either: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
      },
      required: ['kind', 'either'],
    })
  })

  it('name repeated parts once, and stand for the same when they are put back', () => {
    const whole = compactSchema(themeJsonSchema('sections')) as Record<string, unknown>
    const { $defs, ...shared } = shareParts(whole) as { $defs: Record<string, object> }
    expect(Object.keys($defs)).toEqual(expect.arrayContaining(['link', 'tone', 'heading']))
    const restore = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(restore)
      if (typeof value !== 'object' || value === null) return value
      const { $ref, ...rest } = value as Record<string, unknown>
      const target = typeof $ref === 'string' ? $defs[$ref.replace('#/$defs/', '')] : {}
      expect(target).toBeDefined()
      return Object.fromEntries(Object.entries({ ...target, ...rest }).map(([key, inner]) => [key, restore(inner)]))
    }
    expect(restore(shared)).toEqual(whole)
    expect(size({ $defs, ...shared })).toBeLessThan(size(themeJsonSchema('sections')) * 0.8)
  })

  it('show every field of the documents that a patch changes', () => {
    expect(Object.keys(patchOf('settings_update').properties!)).toEqual(['name', 'description', 'contact', 'languages', 'currency', 'calendar', 'timeZone'])
    expect(Object.keys(patchOf('selling_update').properties!)).toEqual(['ordering', 'limits', 'hold', 'workingDays', 'delivery'])
    const text = JSON.stringify(patchOf('selling_update'))
    for (const word of ['onlineMinutes', 'priceType', 'collect', 'freeOver', 'provinces', 'openPerPhone', 'message']) expect(text).toContain(word)
    expect(JSON.stringify(patchOf('settings_update'))).toMatch(/instagram.*hours|hours.*instagram/)
    // Whoever sends a list sends whole items. Nothing else is required.
    expect(text.match(/"required":\[[^\]]*\]/g)).toEqual(['"required":["country"]', '"required":["id","name"]'])
    expect(patchOf('theme_update_draft').description).toContain('theme_describe')
  })

  it('leave no open field without a word on what it takes', () => {
    const open = tools.flatMap(tool => Object.entries(tool.inputSchema.properties ?? {}).flatMap(([name, value]) => {
      const { type, properties, propertyNames, additionalProperties, description } = value as Record<string, unknown>
      const says = properties || (propertyNames && Object.keys(additionalProperties ?? {}).length) || /theme_describe|such as/i.test(String(description))
      return type === 'object' && !says ? [`${tool.name}.${name}`] : []
    }))
    expect(open).toEqual([])
  })

  it('keep the list of tools within bounds', () => {
    if (process.env.SHOW_SIZES) process.stderr.write(`tools ${tools.length} ${size(tools)} sections ${size(lightAnswer('theme.describe', { schema: themeJsonSchema('sections') }))} of ${size(themeJsonSchema('sections'))}\n${tools.map(tool => `${tool.name} ${size(tool)}`).sort((a, b) => +b.split(' ')[1]! - +a.split(' ')[1]!).slice(0, 12).join('\n')}\n`)
    expect(size(tools)).toBeLessThan(84_000)
  })
})

describe('answers for agents', () => {
  const item = { ref: 'M-1', name: 'a', placeholder: 'data:…', files: [{ url: '/small', width: 1 }, { url: '/large', width: 2 }], poster: null }
  it('name one file of a photo, wherever it stands', () => {
    const at = new Date()
    expect(lightAnswer('media.list', { items: [item], at })).toEqual({ items: [{ ref: 'M-1', name: 'a', url: '/large', poster: null }], at })
    expect(lightAnswer('catalog.get-product', { media: [item] })).toEqual({ media: [{ ref: 'M-1', name: 'a', url: '/large', poster: null }] })
    expect(JSON.stringify(lightAnswer('media.get', item))).toBe(JSON.stringify({ ...item, placeholder: undefined }))
    expect(lightAnswer('theme.publish', null)).toBeNull()
  })
})
