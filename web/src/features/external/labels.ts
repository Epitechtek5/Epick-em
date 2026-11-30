import type { MessageKey } from '@/i18n/context'
import type { CompetitionState, DataCapability, ExternalFormat, ExternalMatchState } from './types'

export const capabilityLabelKey = (capability: DataCapability): MessageKey => `external.capabilities.${capability}`

const FORMATS: readonly string[] = ['single_elimination', 'double_elimination', 'round_robin', 'swiss']
// Un format inconnu de cette version s'affiche comme « autre ».
export const externalFormatLabelKey = (format: ExternalFormat): MessageKey =>
  FORMATS.includes(format) ? `external.formats.${format}` : 'external.formats.other'

export const matchStateLabelKey = (state: ExternalMatchState): MessageKey => `external.matchStates.${state}`
export const competitionStateLabelKey = (state: CompetitionState): MessageKey => `external.states.${state}`
