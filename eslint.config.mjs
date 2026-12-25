import { createConfigForNuxt } from '@nuxt/eslint-config'

export default createConfigForNuxt({
  features: { stylistic: true, tooling: true },
}).append(
  { ignores: ['.data/**', '.output/**', '.nuxt/**'] },
  { rules: { '@stylistic/max-statements-per-line': ['error', { max: 2 }] } },
)
