import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineNuxtConfig({
  devtools: { enabled: false },
  css: ['~/assets/base.css'],
  runtimeConfig: { public: { version } },
  devServer: { port: 5173, host: '127.0.0.1' },
  compatibilityDate: '2026-12-01',
  nitro: {
    serverAssets: [{ baseName: 'migrations', dir: './db/migrations' }],
  },
  typescript: {
    strict: true,
    // These import from the app, so they need its aliases and types.
    tsConfig: { include: ['../tests/app/**/*'] },
  },
  telemetry: false,
})
