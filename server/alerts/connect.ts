import { eq } from 'drizzle-orm'
import { alertLinks } from '../db/schema'
import type { MessagingDriver, OpenedLink } from '../drivers/types'
import type { Actor } from '../operations/actor'
import { connectRecipient } from '../operations/alerts/connect'
import { asMessagingError, CHANNEL, endTurn, isSwitchedOn, noteProblem, takeTurn, wentWell } from './channel'
import type { AlertServices } from './channel'
import { shortText } from './text'

const SYSTEM: Actor = { type: 'system', reason: 'alerts' }
const SECOND = 1000
/** Batches in one turn, for a bot that strangers write to a lot. */
const MAX_BATCHES = 3

/**
 * Looks for the chat that opened a link. The shop asks the messenger, so the server needs no address that the messenger can reach,
 * and it only asks while a link is valid. Whatever else people write to the bot is thrown away and never answered.
 */
export async function lookForConnection(services: AlertServices, { link: id }: { link: string }, now: Date, stopping?: AbortSignal): Promise<Date | undefined> {
  const { db } = services
  const [link] = await db.select().from(alertLinks).where(eq(alertLinks.id, id))
  if (!link || link.usedAt || link.expiresAt <= now || !await isSwitchedOn(db)) return
  const inSeconds = (seconds: number) => new Date(now.getTime() + seconds * SECOND)
  const turn = await takeTurn(db, now, { evenPaused: true })
  if ('again' in turn) return inSeconds(2)
  try {
    const driver = await services.driver(CHANNEL)
    if (!driver?.connect) {
      await noteProblem(db, 'not-ready', now)
      return inSeconds(10)
    }
    let after = turn.channel.readAfter
    for (let batch = 0; batch < MAX_BATCHES && !stopping?.aborted; batch++) {
      const { links, next, more } = await driver.connect.opened(after)
      for (const opened of links) await welcome(services, driver, opened, now, stopping)
      // Only now: after a crash the same messages are read again, and a used code connects nobody twice.
      after = next
      await wentWell(db, now, { readAfter: after })
      if (!more) break
    }
    return inSeconds(2)
  }
  catch (thrown) {
    const error = asMessagingError(thrown)
    if (error.kind !== 'slow-down' && error.kind !== 'gone' && error.kind !== 'refused') await noteProblem(db, error.kind, now)
    return inSeconds(error.details.retryAfterSeconds ?? 10)
  }
  finally {
    await endTurn(db, turn.channel)
  }
}

async function welcome({ db, run }: AlertServices, driver: MessagingDriver, opened: OpenedLink, now: Date, stopping?: AbortSignal) {
  const connected = await run(connectRecipient, { driver: CHANNEL, ...opened }, SYSTEM)
  if (!connected || stopping?.aborted) return
  // Only a courtesy: the panel shows the connection too.
  await driver.send({ to: opened.address, text: await shortText(db, connected.language, 'connected'), expiresAt: new Date(now.getTime() + 60 * SECOND), urgent: true })
    .catch(error => void asMessagingError(error))
}
