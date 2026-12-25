import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { writeCompose } from '../../scripts/installs'

it('checks an upgrade with the compose.yaml that servers have, with its ports on this machine only', () => {
  const folder = mkdtempSync(join(tmpdir(), 'hojreh-compose-'))
  try {
    const shipped = resolve(import.meta.dirname, '../../compose.yaml')
    writeCompose(folder, shipped)
    const [file, override] = ['compose.yaml', 'compose.override.yaml'].map(name => readFileSync(join(folder, name), 'utf8'))
    expect(file).toBe(readFileSync(shipped, 'utf8'))
    // Every port that Caddy publishes for everyone, and nothing else.
    const ports = JSON.parse(/^ {2}caddy:[\s\S]+?^ {4}ports: (\[.*\])$/m.exec(file!)![1]!) as string[]
    expect(override).toBe(`services:\n  caddy:\n    ports: !override\n${ports.map(port => `      - "127.0.0.1:${port}"\n`).join('')}`)
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
