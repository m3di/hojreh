import { customType, timestamp } from 'drizzle-orm/pg-core'

/** A moment, stored in UTC. */
export const at = (name: string) => timestamp(name, { withTimezone: true })

/** Search words with their positions and weights. Written and compared through SQL, never read. */
export const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' })
