import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { isSecretField, isSecretsDestination, secretField, secretsGoTo } from '../../shared/private-fields'
import { auditLog, secrets } from '../../server/db/schema'
import { defineDriver } from '../../server/drivers/define'
import { testPayment } from '../../server/drivers/payment/test'
import { describeDriver, drivers, findDriver, loadDriver } from '../../server/drivers/registry'
import { localStorage } from '../../server/drivers/storage/local'
import type { PaymentDriver } from '../../server/drivers/types'
import { configureDriver, listDrivers } from '../../server/operations/drivers'
import { createSecretBox } from '../../server/security/secret-box'
import { paymentContract } from '../contracts/payment'
import { storageContract } from '../contracts/storage'
import { OWNER, testDatabase } from '../support/database'

const secretBox = createSecretBox(Buffer.alloc(32, 7))
vi.mock('../../server/runtime', () => ({ getSecretBox: () => secretBox, getDriverRuntime: () => runtime }))

const uploadsDir = mkdtempSync(join(tmpdir(), 'hojreh-uploads-'))
afterAll(() => rmSync(uploadsDir, { recursive: true, force: true }))
const runtime = { url: 'https://shop.example', uploadsDir }

describe('test payment', () => paymentContract({
  pays: () => testPayment.create({ outcome: 'paid' }, runtime) as PaymentDriver,
  declines: () => testPayment.create({ outcome: 'failed' }, runtime) as PaymentDriver,
}))

describe('local storage', () => {
  storageContract(() => localStorage.create({}, runtime))

  it('leaves nothing behind when an upload breaks off', async () => {
    const storage = localStorage.create({}, runtime)
    const broken = new Readable({ read() { this.destroy(new Error('gone')) } })
    await expect(storage.put('broken/c.png', broken)).rejects.toThrow('gone')
    expect(readdirSync(join(uploadsDir, 'broken'))).toEqual([])
  })
})

describe('secret box', () => {
  it('opens only with the same key and name, and notices changes', () => {
    const sealed = secretBox.seal('a', 'سرّی')
    expect(secretBox.open('a', sealed)).toBe('سرّی')
    expect(secretBox.seal('a', 'سرّی')).not.toBe(sealed)
    expect(() => secretBox.open('b', sealed)).toThrow('cannot be decrypted')
    expect(() => createSecretBox(Buffer.alloc(32, 8)).open('a', sealed)).toThrow('cannot be decrypted')
    expect(() => secretBox.open('a', sealed.slice(0, -4) + 'AAAA')).toThrow('cannot be decrypted')
  })
})

describe('driver settings', () => {
  const KEY = 'sk-very-private'
  const gateway = defineDriver({
    kind: 'payment',
    id: 'gateway',
    name: { fa: 'درگاه', en: 'Gateway' },
    capabilities: [],
    settings: z.strictObject({ apiKey: secretField('API key', { min: 8 }), sandbox: z.boolean().default(false) }),
    create: settings => ({
      start: async () => ({ type: 'offline', reference: JSON.stringify(settings) }),
      verify: async () => ({ status: 'pending' }),
    }),
  })
  let database: Awaited<ReturnType<typeof testDatabase>>
  beforeAll(async () => {
    database = await testDatabase()
    drivers.push(gateway)
  })
  afterAll(() => {
    drivers.pop()
    return database.pool.end()
  })

  const configure = (input: object) => database.run(configureDriver, { kind: 'payment', id: 'gateway', ...input }, OWNER)
  const load = () => loadDriver(database.db, 'payment', 'gateway', { secretBox, runtime })

  it('describes the form with its secret fields', () => {
    expect(describeDriver(gateway)).toMatchObject({ secretFields: ['apiKey'], settingsSchema: { properties: { sandbox: { default: false } } } })
  })

  it('stores the secret encrypted, shows only that it is set, and gives it to the driver', async () => {
    await expect(configure({ enabled: true })).rejects.toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'apiKey' }] } })
    expect(await load()).toBeNull()

    const saved = await configure({ enabled: true, patch: { apiKey: KEY } })
    await configure({ patch: { sandbox: true } })
    const listed = await database.run(listDrivers, {}, OWNER)
    expect(listed.find(item => item.id === 'gateway')).toMatchObject({ enabled: true, settings: { sandbox: true }, secretsSet: ['apiKey'] })
    expect((await (await load())!.start({} as never)).reference).toBe(JSON.stringify({ apiKey: KEY, sandbox: true }))

    const everything = JSON.stringify([
      saved, listed, await database.db.select().from(secrets), await database.db.select().from(auditLog),
    ])
    expect(everything).not.toContain(KEY)
  })

  it('does not repeat a rejected secret, and is off once the secret is removed', async () => {
    const error = await configure({ patch: { apiKey: 'short77' } }).catch(caught => caught)
    expect(error.code).toBe('invalid_input')
    expect(JSON.stringify(error)).not.toContain('short77')
    await expect(configure({ patch: { apiKey: null } })).rejects.toMatchObject({ code: 'invalid_input' })
    await configure({ enabled: false })
    expect(await load()).toBeNull()
    // Switched off it needs no key, so the stored one can be taken away, but it cannot be switched on again without one.
    await configure({ patch: { apiKey: null } })
    expect((await database.run(listDrivers, {}, OWNER)).find(item => item.id === 'gateway')).toMatchObject({ enabled: false, secretsSet: [] })
    await expect(configure({ enabled: true })).rejects.toMatchObject({ details: { issues: [{ path: 'apiKey' }] } })
  })

  it('counts a secret that was stored with another key as missing, and keeps it', async () => {
    await configure({ enabled: true, patch: { apiKey: KEY } })
    const name = 'driver/payment/gateway/apiKey'
    const [before] = await database.db.select().from(secrets)
    const ciphertext = createSecretBox(Buffer.alloc(32, 99)).seal(name, KEY)
    await database.db.update(secrets).set({ ciphertext })
    expect(await load()).toBeNull()
    expect((await database.run(listDrivers, {}, OWNER)).find(item => item.id === 'gateway')).toMatchObject({ secretsSet: [], secretsUnreadable: ['apiKey'] })
    await configure({ enabled: false, patch: { sandbox: false } })
    await expect(configure({ enabled: true })).rejects.toMatchObject({ details: { issues: [{ path: 'apiKey' }] } })
    expect(await database.db.select({ ciphertext: secrets.ciphertext }).from(secrets)).toEqual([{ ciphertext }])
    // The old key is back.
    await database.db.update(secrets).set({ ciphertext: before!.ciphertext })
    await configure({ enabled: true })
    expect(await load()).not.toBeNull()
  })

  it('sends a stored secret to no other address: it has to be entered again, also while switched off and for the way back', async () => {
    const relay = defineDriver({
      kind: 'payment', id: 'relay', name: { fa: 'واسطه', en: 'Relay' }, capabilities: [],
      settings: z.strictObject({ apiKey: secretField('API key'), backup: secretField('Another key').optional(), server: secretsGoTo(z.url()).optional(), note: z.string().optional() }),
      create: settings => ({ start: async () => ({ type: 'offline', reference: JSON.stringify(settings) }), verify: async () => ({ status: 'pending' }) }),
    })
    drivers.push(relay)
    try {
      const change = (patch: object, enabled?: boolean) => database.run(configureDriver, { kind: 'payment', id: 'relay', enabled, patch: patch as Record<string, unknown> }, OWNER)
      const again = (...paths: string[]) => ({ code: 'invalid_input', details: { issues: paths.map(path => ({ path, reason: 'secret_needed_again' })) } })
      const [one, two] = ['https://one.example', 'https://two.example']
      expect(describeDriver(relay).destinationFields).toEqual(['server'])
      await change({ apiKey: KEY }, true)
      await expect(change({ server: one })).rejects.toMatchObject(again('apiKey'))
      await expect(change({ server: one }, false)).rejects.toMatchObject(again('apiKey'))
      await change({ server: one, apiKey: KEY, backup: KEY }, false)
      await expect(change({ server: two })).rejects.toMatchObject(again('apiKey', 'backup'))
      await expect(change({ server: null, apiKey: KEY })).rejects.toMatchObject(again('backup'))
      // One that cannot be read now can be read again when the old key is back.
      const [stored] = await database.db.select().from(secrets).where(eq(secrets.name, 'driver/payment/relay/apiKey'))
      await database.db.update(secrets).set({ ciphertext: 'broken' }).where(eq(secrets.name, stored!.name))
      await expect(change({ server: two, backup: KEY })).rejects.toMatchObject(again('apiKey'))
      await database.db.update(secrets).set({ ciphertext: stored!.ciphertext }).where(eq(secrets.name, stored!.name))
      expect((await database.run(listDrivers, {}, OWNER)).find(item => item.id === 'relay')!.settings).toEqual({ server: one })
      // The same address, another setting, or no secret left to send.
      await change({ server: one, note: 'x' }, true)
      await change({ server: null, apiKey: KEY, backup: null })
      await change({ server: two, apiKey: null }, false)
    }
    finally {
      drivers.splice(drivers.indexOf(relay), 1)
    }
  })

  it('knows of every driver with secrets which setting is an address', () => {
    for (const { id, settings } of drivers) {
      const fields = Object.entries(settings.shape as Record<string, z.ZodType>)
      if (!fields.some(([, field]) => isSecretField(field))) continue
      for (const [name, field] of fields) if (/url|host|server|address|endpoint/i.test(name)) expect(isSecretsDestination(field), `${id}.${name}`).toBe(true)
    }
    expect(describeDriver(findDriver('messaging', 'telegram')!).destinationFields).toEqual(['apiUrl'])
  })

  it('refuses drivers and settings it does not know', async () => {
    await expect(configure({ id: 'nope' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(configure({ patch: { other: 1 } })).rejects.toMatchObject({ code: 'invalid_input' })
  })
})
