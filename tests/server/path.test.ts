import { expect, it } from 'vitest'
import { isPanelAddress, isPrivatePage } from '../../server/security/path'

it('knows private pages however their address is written', () => {
  for (const address of ['/en/order/12?key=x', '/en/ORDER/12?key=x', '/EN/Order/12', '//en//order/12', '/en/%6Frder/12', '/en/basket', '/fa/Checkout?x', '/en\\order/1', '/en/order/%']) {
    expect(isPrivatePage(address), address).toBe(true)
  }
  for (const address of ['/en/orders-explained', '/en/products?next=/en/order/1', '/en', '/panel/orders']) expect(isPrivatePage(address), address).toBe(false)
})

it('knows the panel however its address is written', () => {
  for (const address of ['/panel', '/PANEL/orders', '/panel?x', '//panel/', '/%70anel']) expect(isPanelAddress(address), address).toBe(true)
  for (const address of ['/panels', '/en/panel', '/']) expect(isPanelAddress(address), address).toBe(false)
})
