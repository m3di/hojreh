import { expect, it } from 'vitest'
import { MessagingError } from '../../server/drivers/types'
import type { Message, MessagingDriver } from '../../server/drivers/types'

/** What every messenger must do. `silent` is one whose service cannot be reached, `secret` what no error may contain. */
export function messagingContract(make: { works: () => MessagingDriver, refuses: () => MessagingDriver, silent: () => MessagingDriver, to: string, secret: string }) {
  const message = (change: Partial<Message> = {}): Message => ({ to: make.to, text: 'سلام *دنیا* <b>', expiresAt: new Date(Date.now() + 60_000), urgent: true, ...change })
  const failure = (driver: MessagingDriver, change?: Partial<Message>) => driver.send(message(change)).then(() => null, error => error as MessagingError)

  it('sends a message and gives it an id', async () => {
    const { id, status } = await make.works().send(message())
    expect(id).not.toBe('')
    expect(['queued', 'sent', 'delivered']).toContain(status)
  })

  it('never sends a message whose time is over', async () => {
    expect((await make.works().send(message({ expiresAt: new Date(Date.now() - 1) }))).status).toBe('expired')
  })

  it('tells wrong settings from a service that cannot be reached, without a secret in the error', async () => {
    const [refused, unreachable] = [await failure(make.refuses()), await failure(make.silent())]
    expect(refused).toBeInstanceOf(MessagingError)
    expect([refused!.kind, unreachable!.kind]).toEqual(['bad-token', 'no-connection'])
    for (const error of [refused!, unreachable!]) {
      expect(`${error.stack} ${JSON.stringify(error)} ${JSON.stringify(error.details)}`).not.toContain(make.secret)
      expect(error.cause).toBeUndefined()
    }
  })
}
