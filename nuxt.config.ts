import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineNuxtConfig({
  // The storefront's components go by their own names, without the folder's.
  components: [{ path: '~/components/shop', pathPrefix: false }, '~/components'],
  devtools: { enabled: false },
  // Pages of the storefront turn their transition on themselves: the panel changes pages without one.
  app: { viewTransition: { enabled: false } },
  css: ['~/assets/base.css'],
  runtimeConfig: { public: { version } },
  devServer: { port: 5173, host: '127.0.0.1' },
  experimental: {
    viewTransition: true,
    defaults: { nuxtLink: { prefetchOn: { visibility: false, interaction: true } } },
  },
  compatibilityDate: '2026-12-01',
  nitro: {
    // Scripts and styles are compressed once, at build time.
    compressPublicAssets: true,
    serverAssets: [{ baseName: 'migrations', dir: './db/migrations' }],
  },
  typescript: {
    strict: true,
    // These import from the app, so they need its aliases and types.
    tsConfig: { include: ['../tests/app/**/*'] },
  },
  telemetry: false,
  hooks: {
    // No hints for code a page may never need, such as the panel's texts. Links fetch their page on intent.
    'build:manifest': (manifest) => {
      for (const file of Object.values(manifest)) file.dynamicImports = []
    },
  },
})
