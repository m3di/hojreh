import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { FIRST_ALERT_KINDS } from '../../../shared/alerts'
import { personalField } from '../../../shared/private-fields'
import { REACHABLE } from '../../alerts/channel'
import { alertLinks, alertRecipients } from '../../db/schema'
import { personal } from '../../security/redact'
import { hashToken } from '../../security/tokens'
import { defineOperation } from '../define'

/** A name from outside as one line, without signs that show nothing or turn the direction. */
const readableName = (name: string) => [...name.replace(/[\p{Cc}\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2069\uFEFF]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('')

/**
 * Not in the registry, so nobody can call it by name: only the job that asks the messenger does. A chat is connected by the code of
 * a link and nothing else. One that is wrong, used, too old, or meant for the other kind of chat changes nothing.
 */
export const connectRecipient = defineOperation({
  name: 'alerts.connect',
  description: 'Connects the chat that opened a link.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({
    driver: z.string(), code: z.string().max(64), address: personalField(z.string().max(100)), target: z.enum(['person', 'group']), name: personalField(z.string()),
  }),
  permission: 'alerts.write',
  risk: 'never',
  async run(ctx, { driver, code, address, target, name: given }) {
    ctx.markSecret(code)
    const [link] = await ctx.db.select().from(alertLinks).where(and(eq(alertLinks.codeHash, hashToken(code)), eq(alertLinks.driver, driver))).for('update')
    if (!link || link.usedAt || link.expiresAt <= ctx.now || link.target !== target) return null
    const name = readableName(given)
    // Somebody who connects again keeps what was chosen for them.
    const [recipient] = await ctx.db.insert(alertRecipients).values({ driver, address, target, name, language: link.language, kinds: FIRST_ALERT_KINDS, connectedAt: ctx.now })
      .onConflictDoUpdate({ target: [alertRecipients.driver, alertRecipients.address], set: { name, language: link.language, connectedAt: ctx.now, ...REACHABLE } }).returning()
    const { id, language, kinds, details } = recipient!
    await ctx.db.update(alertLinks).set({ usedAt: ctx.now, recipientId: id }).where(eq(alertLinks.id, link.id))
    ctx.audit({ target: `alerts/${id}`, after: { name: personal(name), to: target, language, kinds, details } })
    return { id, language }
  },
})
