import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { ALERT_KINDS, ALERT_LINK_MINUTES } from '../../../shared/alerts'
import type { AlertProblem } from '../../../shared/alerts'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { asMessagingError, CHANNEL, isSwitchedOn, noteProblem, noteRefusal, REACHABLE, wentWell } from '../../alerts/channel'
import { moveRecipient } from '../../alerts/deliver'
import { shortText } from '../../alerts/text'
import { alertChannels, alertLinks, alertRecipients, alerts } from '../../db/schema'
import { loadDriver } from '../../drivers/registry'
import type { MessagingDriver, MessagingError } from '../../drivers/types'
import { enqueue, wakeJobs } from '../../jobs/queue'
import { getDb, getDriver, getDriverRuntime, getSecretBox } from '../../runtime'
import { personal } from '../../security/redact'
import { hashToken } from '../../security/tokens'
import { defineOperation } from '../define'
import type { OperationContext, ReviewContext } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
/** More than one person may be connecting somebody. Older links stop working. */
const OPEN_LINKS = 5

const recipientField = z.int().min(1).max(2_147_483_647).describe('`id` from alerts.list')

async function readRecipient(ctx: ReviewContext, id: number) {
  const [row] = await ctx.db.select().from(alertRecipients).where(eq(alertRecipients.id, id)).for('update')
  if (!row) throw new OperationError('not_found', `There is no recipient ${id}. alerts.list shows them.`)
  return row
}

const stateOf = ({ language, kinds, details }: Pick<typeof alertRecipients.$inferSelect, 'language' | 'kinds' | 'details'>) => ({ language, kinds, details })

export const listAlerts = defineOperation({
  name: 'alerts.list',
  description: 'Whether staff get alerts in Telegram, what is wrong if not, and who gets which kinds: `money` warnings, `transfer` said to be sent, new `order`, low `stock`. Recipients are added at /panel/alerts, not by tools.',
  kind: 'read',
  input: noInput,
  permission: 'alerts.read',
  risk: 'direct',
  async run(ctx) {
    const isOn = await isSwitchedOn(ctx.db)
    const isReady = isOn && await loadDriver(ctx.db, 'messaging', CHANNEL, { secretBox: getSecretBox(), runtime: getDriverRuntime() }) !== null
    const [channel] = await ctx.db.select().from(alertChannels).where(eq(alertChannels.driver, CHANNEL))
    const recipients = await ctx.db.select().from(alertRecipients).where(eq(alertRecipients.driver, CHANNEL)).orderBy(asc(alertRecipients.id))
    const links = await ctx.db.select().from(alertLinks).where(and(eq(alertLinks.driver, CHANNEL), gt(alertLinks.expiresAt, ctx.now))).orderBy(desc(alertLinks.createdAt))
    const problem: AlertProblem | null = !isOn ? null : isReady ? channel?.problem ?? null : 'not-ready'
    return {
      on: isOn,
      /** The bot that writes, once Telegram has been asked. */
      bot: channel?.accountName ?? null,
      problem,
      problemSince: problem ? channel?.problemSince ?? null : null,
      /** One failed try means little. This is what is worth telling. */
      lasting: problem !== null && (problem !== 'no-connection' || channel!.failures >= 3),
      deliveredAt: channel?.deliveredAt ?? null,
      waiting: await ctx.db.$count(alerts, inArray(alerts.state, ['waiting', 'sending'])),
      /** Messages of the last seven days that nobody got. */
      missed: await ctx.db.$count(alerts, and(inArray(alerts.state, ['expired', 'failed']), gt(alerts.at, new Date(ctx.now.getTime() - 7 * DAY)))),
      recipients: recipients.map(({ id, target, name, connectedAt, unreachableAt, refusedSince, ...row }) => ({
        id, target,
        // What people call themselves outside the shop is their own data, and could be meant to mislead an agent.
        name: ctx.actor.type === 'mcp' ? null : name,
        ...stateOf(row), connectedAt, reachable: unreachableAt === null && refusedSince === null,
        /** Refuses messages for an unknown reason. They wait, and are tried again. */
        refusing: unreachableAt === null && refusedSince !== null,
      })),
      /** Links for connecting that are valid or were just used. The links themselves are only shown when they are made. */
      links: links.map(({ id, target, expiresAt, recipientId, usedAt }) => ({ id, target, expiresAt, used: usedAt !== null, recipient: recipientId })),
    }
  },
})

type Asked<Result> = { result: Result } | { problem: MessagingError } | { off: true }

/** Asks the messenger before the transaction opens. What went wrong is a result too, because the shop remembers it. */
async function ask<Result>(work: (driver: MessagingDriver) => Promise<Result>): Promise<Asked<Result>> {
  const driver = await getDriver('messaging', CHANNEL)
  if (!driver) return { off: true }
  return work(driver).then(result => ({ result }), error => ({ problem: asMessagingError(error) }))
}

/** Saves how it went. Returns the problem, which the panel explains, or null. */
async function settle(ctx: OperationContext, asked: Asked<unknown>): Promise<MessagingError['kind'] | null> {
  if ('off' in asked && !await isSwitchedOn(ctx.db)) throw new OperationError('conflict', 'Messages through Telegram are switched off.', { reason: 'alerts_off' })
  await ctx.db.insert(alertChannels).values({ driver: CHANNEL }).onConflictDoNothing()
  if ('result' in asked) {
    await wentWell(ctx.db, ctx.now)
    return null
  }
  const kind = 'off' in asked ? 'not-ready' : asked.problem.kind
  // Only about this chat, so the messenger itself works.
  if (kind === 'gone' || kind === 'refused') await wentWell(ctx.db, ctx.now)
  else if (kind !== 'slow-down') await noteProblem(ctx.db, kind, ctx.now)
  return kind
}

const askAccount = () => ask(async (driver) => {
  const account = await driver.connect!.account()
  return { ...account, link: (code: string, target: 'person' | 'group') => driver.connect!.link(account.name, code, target) }
})

async function saveAccount(ctx: OperationContext, { id, name }: { id: string, name: string }, isFresh: boolean) {
  const [channel] = await ctx.db.select().from(alertChannels).where(eq(alertChannels.driver, CHANNEL)).for('update')
  await ctx.db.update(alertChannels).set({
    accountId: id, accountName: name,
    // Another bot counts its messages differently, and after a quiet week Telegram starts at any number.
    ...(isFresh || channel?.accountId !== id) && { readAfter: null },
  }).where(eq(alertChannels.driver, CHANNEL))
}

export const checkAlerts = defineOperation({
  name: 'alerts.check',
  description: 'Asks Telegram which bot the stored token belongs to, and lets waiting messages go on if that works.',
  kind: 'write',
  input: noInput,
  permission: 'alerts.write',
  risk: 'never',
  prepare: askAccount,
  async run(ctx, _input, asked) {
    const problem = await settle(ctx, asked)
    if ('result' in asked) await saveAccount(ctx, asked.result, false)
    const bot = 'result' in asked ? asked.result.name : null
    ctx.audit({ target: 'alerts', after: { bot, problem } })
    return { bot, problem }
  },
})

export const createAlertLink = defineOperation({
  name: 'alerts.create-link',
  description: 'Makes a link that connects one person or group, once, within a few minutes. Whoever opens it gets the shop\'s messages.',
  kind: 'write',
  input: z.strictObject({ target: z.enum(['person', 'group']), language: z.enum(LANGUAGE_CODES) }),
  permission: 'alerts.write',
  risk: 'never',
  prepare: askAccount,
  async run(ctx, { target, language }, asked) {
    const problem = await settle(ctx, asked)
    if (!('result' in asked)) {
      ctx.audit({ target: 'alerts', after: { link: null, problem } })
      return { link: null, problem }
    }
    const open = await ctx.db.select({ id: alertLinks.id }).from(alertLinks)
      .where(and(gt(alertLinks.expiresAt, ctx.now), isNull(alertLinks.usedAt))).orderBy(desc(alertLinks.createdAt))
    await saveAccount(ctx, asked.result, !open.length)
    const tooMany = open.slice(OPEN_LINKS - 1).map(row => row.id)
    if (tooMany.length) await ctx.db.delete(alertLinks).where(inArray(alertLinks.id, tooMany))

    const code = randomBytes(24).toString('base64url')
    ctx.markSecret(code)
    const expiresAt = new Date(ctx.now.getTime() + ALERT_LINK_MINUTES * MINUTE)
    const [link] = await ctx.db.insert(alertLinks).values({ driver: CHANNEL, codeHash: hashToken(code), target, language, createdAt: ctx.now, expiresAt }).returning()
    await enqueue(ctx.db, 'alert.connect', link!.id, { link: link!.id }, ctx.now)
    ctx.audit({ target: 'alerts', after: { link: target, expiresAt } })
    return { link: { id: link!.id, url: asked.result.link(code, target), expiresAt }, problem: null }
  },
})

export const switchAlerts = defineOperation({
  name: 'alerts.switch',
  description: 'Turns kinds of alerts on or off for one recipient. Others stay as they are.',
  kind: 'write',
  input: z.strictObject({
    recipient: recipientField,
    kinds: z.strictObject(Object.fromEntries(ALERT_KINDS.map(kind => [kind, z.boolean().optional()])) as Record<typeof ALERT_KINDS[number], z.ZodOptional<z.ZodBoolean>>),
  }),
  permission: 'alerts.write',
  risk: 'direct',
  async run(ctx, { recipient: id, kinds: wanted }) {
    const row = await readRecipient(ctx, id)
    const kinds = ALERT_KINDS.filter(kind => wanted[kind] ?? row.kinds.includes(kind))
    await ctx.db.update(alertRecipients).set({ kinds }).where(eq(alertRecipients.id, id))
    ctx.audit({ target: `alerts/${id}`, before: { kinds: row.kinds }, after: { kinds } })
    return { id, kinds }
  },
})

export const updateRecipient = defineOperation({
  name: 'alerts.update-recipient',
  description: 'Sets the language of the messages for one recipient, and whether they also name the customer, the city and the goods.',
  kind: 'write',
  input: z.strictObject({ recipient: recipientField, language: z.enum(LANGUAGE_CODES).optional(), details: z.boolean().optional() }),
  permission: 'alerts.write',
  // It decides which data of customers leaves the shop.
  risk: 'never',
  async run(ctx, { recipient: id, language, details }) {
    const row = await readRecipient(ctx, id)
    const next = { ...row, language: language ?? row.language, details: details ?? row.details }
    await ctx.db.update(alertRecipients).set({ language: next.language, details: next.details }).where(eq(alertRecipients.id, id))
    ctx.audit({ target: `alerts/${id}`, before: stateOf(row), after: stateOf(next) })
    return { id, ...stateOf(next) }
  },
})

export const removeRecipient = defineOperation({
  name: 'alerts.remove-recipient',
  description: 'Ends the messages for one recipient, also those that still wait.',
  kind: 'write',
  input: z.strictObject({ recipient: recipientField }),
  permission: 'alerts.write',
  risk: 'never',
  async run(ctx, { recipient: id }) {
    const row = await readRecipient(ctx, id)
    await ctx.db.delete(alertRecipients).where(eq(alertRecipients.id, id))
    ctx.audit({ target: `alerts/${id}`, before: { name: personal(row.name), to: row.target, ...stateOf(row) } })
    return { id }
  },
})

export const sendTestAlert = defineOperation({
  name: 'alerts.send-test',
  description: 'Sends a test message to one recipient at once. One that could not be reached before gets messages again when it arrives.',
  kind: 'write',
  input: z.strictObject({ recipient: recipientField }),
  permission: 'alerts.write',
  risk: 'never',
  async prepare({ now }, { recipient: id }) {
    const db = getDb()
    const [row] = await db.select().from(alertRecipients).where(eq(alertRecipients.id, id))
    if (!row) throw new OperationError('not_found', `There is no recipient ${id}. alerts.list shows them.`)
    const text = await shortText(db, row.language, 'trial')
    return ask(async (driver) => {
      const send = (to: string) => driver.send({ to, text, expiresAt: new Date(now.getTime() + MINUTE), urgent: true }).then(() => to)
      return send(row.address).catch((error) => {
        const { details } = asMessagingError(error)
        if (details.movedTo) return send(details.movedTo)
        throw error
      })
    })
  },
  async run(ctx, { recipient: id }, asked) {
    const row = await readRecipient(ctx, id)
    const problem = await settle(ctx, asked)
    if ('result' in asked) {
      if (asked.result !== row.address) await moveRecipient(ctx.db, id, asked.result)
      await ctx.db.update(alertRecipients).set(REACHABLE).where(eq(alertRecipients.id, id))
      if (row.refusedSince) await wakeJobs(ctx.db, 'alert.deliver', ctx.now)
      await ctx.db.update(alertChannels).set({ deliveredAt: ctx.now }).where(eq(alertChannels.driver, CHANNEL))
    }
    else if (problem === 'gone') {
      await ctx.db.update(alertRecipients).set({ unreachableAt: ctx.now }).where(and(eq(alertRecipients.id, id), isNull(alertRecipients.unreachableAt)))
    }
    else if (problem === 'refused') await noteRefusal(ctx.db, row, ctx.now)
    ctx.audit({ target: `alerts/${id}`, after: { tested: problem === null, problem } })
    return { sent: problem === null, problem }
  },
})

export const alertsOperations = [listAlerts, checkAlerts, createAlertLink, switchAlerts, updateRecipient, removeRecipient, sendTestAlert] as const
