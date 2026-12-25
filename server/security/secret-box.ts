import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

export interface SecretBox {
  /** Encrypts a value for one name. It cannot be opened under another name. */
  seal(name: string, value: string): string
  open(name: string, sealed: string): string
  /** A text that only this server can make, always the same for the same purpose and value. For links nobody can guess. */
  sign(purpose: string, value: string): string
}

const VERSION = 'v1'

/** AES-256-GCM. The secret's name is authenticated, so rows cannot be swapped in the database. */
export function createSecretBox(key: Buffer): SecretBox {
  const signingKey = Buffer.from(hkdfSync('sha256', key, '', 'hojreh/sign', 32))
  return {
    sign: (purpose, value) => createHmac('sha256', signingKey).update(JSON.stringify([purpose, value])).digest('base64url'),
    seal(name, value) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(name))
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return [VERSION, iv, cipher.getAuthTag(), data]
        .map(part => typeof part === 'string' ? part : part.toString('base64url'))
        .join('.')
    },
    open(name, sealed) {
      const [version, iv, tag, data] = sealed.split('.')
      if (version !== VERSION || !iv || !tag || data === undefined) throw new Error(`Secret ${name} has an unknown format`)
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 })
        decipher.setAAD(Buffer.from(name))
        decipher.setAuthTag(Buffer.from(tag, 'base64url'))
        return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
      }
      catch {
        throw new Error(`Secret ${name} cannot be decrypted. Was HOJREH_SECRET_KEY changed?`)
      }
    },
  }
}
