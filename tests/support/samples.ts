import { randomUUID } from 'node:crypto'

/** Things to try operations on. `run` runs an operation by its name, as an owner. */
export type Run = (name: string, input: unknown) => Promise<unknown>

/** An order with everything that an operation could change. */
export const sampleOrder = async (run: Run, payment: string) => (await placeSample(run, payment)).number

export async function prepareSale(run: Run) {
  await run('drivers.configure', { kind: 'payment', id: 'manual-transfer', enabled: true, patch: { holder: 'Sample Shop', card: '6037990000000006' } })
  await run('drivers.configure', { kind: 'payment', id: 'cash-on-delivery', enabled: true })
  await run('selling.update', { patch: { delivery: [{ id: 'post', name: { en: 'Post' }, price: 0 }], limits: { openPerPhone: 0 } } })
  const { ref } = await run('catalog.create-product', { title: { en: 'Cup' }, status: 'active', variants: [{ price: 1000, stock: 5 }] }) as { ref: string }
  const { variants } = await run('catalog.get-product', { product: ref }) as { variants: { ref: string }[] }
  const { started, basket } = await run('basket.add', { basket: null, language: 'en', variant: variants[0]!.ref, quantity: 2 }) as { started: string, basket: { fingerprint: string } }
  return { started, basket }
}

export async function placeSample(run: Run, payment: string) {
  const { started, basket } = await prepareSale(run)
  return await run('checkout.place', placeInput(started, basket.fingerprint, payment)) as { number: string, key: string }
}

export const placeInput = (basket: string, fingerprint: string, payment: string) => {
  const contact = { name: 'Sample', phone: '09120000000', country: 'IR', province: 'tehran', city: 'Tehran', address: 'Sample street 5', postalCode: '1234567891' }
  return {
    basket, language: 'en', key: randomUUID(), contact, delivery: 'post', payment, expectedTotal: 2000, fingerprint, source: null,
  }
}

export const samplePage = (run: Run) => run('pages.create', { title: { en: 'Shipping' }, sections: [{ type: 'rich-text', settings: { body: { en: 'By post.' } } }] }) as Promise<{ ref: string }>

type Product = { ref: string }
/** The products of the demo shop, which is loaded once. */
export async function sampleProducts(run: Run) {
  if (!(await run('catalog.list-products', {}) as { products: Product[] }).products.length) await run('catalog.load-demo', {})
  return (await run('catalog.list-products', {}) as { products: [Product, Product, Product] }).products
}

/** Names that an agent could choose for its own things, and that mean something else to Hojreh. */
export const HOSTILE_NAMES = ['stock', 'ref', 'price', 'token', 'note', 'id', 'status', 'updatedat'] as const

/** A product on the shop with up to three options that have such names. The small one is cheap, the full one is dear. */
export async function hostileProduct(run: Run, names: readonly string[] = ['stock', 'ref', 'token']) {
  const options = names.map(key => ({ key, name: { en: key }, values: [{ key: 'small', label: { en: 'Small' } }, { key: 'full', label: { en: 'Full' } }] }))
  const chosen = (value: string) => Object.fromEntries(names.map(key => [key, value]))
  const { ref } = await run('catalog.create-product', {
    title: { en: 'Perfume' }, status: 'active', options, variants: [{ price: 1_000_000, stock: 5, options: chosen('small') }, { price: 20_000_000, stock: 5, options: chosen('full') }],
  }) as { ref: string }
  const { variants } = await run('catalog.get-product', { product: ref }) as { variants: { ref: string }[] }
  return { ref, options, chosen, small: variants[0]!.ref, full: variants[1]!.ref }
}
