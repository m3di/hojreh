import { expect, it } from 'vitest'
import { configWarnings, loadConfig } from '../../server/config'

const valid = {
  DATABASE_URL: 'postgres://db/shop', HOJREH_URL: 'https://shop.example', HOJREH_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
}

it('reads a production configuration', () => {
  expect(loadConfig(valid, { dev: false })).toMatchObject({ url: 'https://shop.example', setupToken: null, trustProxy: false })
})

it('reports every problem at once without printing values', () => {
  const attempt = () => loadConfig({ HOJREH_SECRET_KEY: 'c2hvcnQ=', HOJREH_SETUP_TOKEN: 'tiny' }, { dev: false })
  expect(attempt).toThrow(/DATABASE_URL[\s\S]*HOJREH_URL[\s\S]*HOJREH_SECRET_KEY[\s\S]*HOJREH_SETUP_TOKEN/)
  expect(attempt).not.toThrow(/c2hvcnQ|tiny/)
})

it.each(['https://shop.example/', 'https://shop.example/shop', 'https://shop.example?a=1', 'https://me@shop.example', 'shop.example', 'ftp://shop.example', 'https://'])(
  'refuses %s as the address, which the proxy would not serve', url => expect(() => loadConfig({ ...valid, HOJREH_URL: url }, { dev: false })).toThrow('without a slash'))

it('warns when an https shop does not trust its proxy', () => {
  const warnings = (env: object) => configWarnings(loadConfig({ ...valid, ...env }, { dev: false }))
  expect(warnings({})).toEqual([expect.stringContaining('HOJREH_TRUST_PROXY')])
  expect(warnings({ HOJREH_TRUST_PROXY: 'true' })).toEqual([])
  expect(warnings({ HOJREH_URL: 'http://localhost:3000' })).toEqual([])
})
