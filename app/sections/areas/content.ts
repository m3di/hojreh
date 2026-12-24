import { banner } from '../banner/schema'
import { hero } from '../hero/schema'
import { richText } from '../rich-text/schema'
import { trustBadges } from '../trust-badges/schema'
import { videoStrip } from '../video-strip/schema'

export const contentSections = [hero, banner, videoStrip, trustBadges, richText] as const
