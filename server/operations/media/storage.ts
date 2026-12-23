import { localStorage } from '../../drivers/storage/local'
import type { StorageDriver } from '../../drivers/types'
import { getConfig } from '../../runtime'

/**
 * Where media files are kept. Only the server's disk for now, which needs no settings. A second storage
 * driver has to be chosen here, without a query per call: lists ask for the address of every file.
 */
export function mediaStorage(): StorageDriver {
  const { url, uploadsDir } = getConfig()
  return localStorage.create({}, { url, uploadsDir })
}
