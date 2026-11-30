// Modèle neutre des tournois externes (crate `connectors`, model.rs) : aucune règle propre à un
// fournisseur ici. Une donnée que la source ne fournit pas vaut `null` ou une liste vide.

export const CAPABILITIES = [
  'search',
  'url_resolution',
  'phases',
  'groups',
  'matches',
  'games',
  'characters',
  'stages',
  'seeds',
  'standings',
  'incremental_sync',
] as const
export type Capability = (typeof CAPABILITIES)[number]
export type Capabilities = Partial<Record<Capability, boolean>>

// Capacités qui décrivent des données de compétition (les autres décrivent la source).
export const DATA_CAPABILITIES = [
  'phases',
  'groups',
  'seeds',
  'standings',
  'matches',
  'games',
  'characters',
  'stages',
] as const satisfies readonly Capability[]
export type DataCapability = (typeof DATA_CAPABILITIES)[number]

// GET /connectors : source configurée sur le serveur.
export interface Connector {
  id: string
  display_name: string
  capabilities: Capabilities
}

export interface ExternalReference {
  provider: string
  external_id: string
  slug: string | null
  name: string
  url: string | null
  // Secondes Unix.
  starts_at: number | null
  ends_at: number | null
}

export type CompetitionState = 'created' | 'active' | 'completed'

export interface ExternalEventReference {
  external_id: string
  name: string
  game: string | null
  url: string | null
  starts_at: number | null
  state: CompetitionState
  entrant_count: number | null
}

export type ExternalFormat = 'single_elimination' | 'double_elimination' | 'round_robin' | 'swiss' | 'other'

export interface ExternalGroup {
  external_id: string
  label: string | null
  format: ExternalFormat | null
  state: CompetitionState
  url: string | null
}

export interface ExternalPhase {
  external_id: string
  name: string
  order: number | null
  format: ExternalFormat | null
  state: CompetitionState
  groups: ExternalGroup[]
}

export interface ExternalEntrant {
  external_id: string
  name: string
  seed: number | null
}

export interface ExternalStanding {
  entrant_id: string
  placement: number
}

export interface ExternalGame {
  external_id: string | null
  order: number
  winner_entrant_id: string | null
  stage: string | null
  selections: { entrant_id: string; character: string | null }[]
}

export type ExternalMatchState = 'pending' | 'in_progress' | 'completed'
export const EXTERNAL_MATCH_STATES: readonly ExternalMatchState[] = ['pending', 'in_progress', 'completed']

export interface ExternalMatch {
  external_id: string
  phase_id: string | null
  group_id: string | null
  round: number | null
  round_label: string | null
  state: ExternalMatchState
  slots: { entrant_id: string | null; score: number | null }[]
  winner_entrant_id: string | null
  forfeit: boolean
  games: ExternalGame[]
  url: string | null
}

export interface ExternalEvent extends ExternalEventReference {
  phases: ExternalPhase[]
  entrants: ExternalEntrant[]
  matches: ExternalMatch[]
  standings: ExternalStanding[]
}

export interface ExternalSnapshot extends ExternalReference {
  state: CompetitionState
  events: ExternalEvent[]
}

// GET /tournaments/{id}/source : origine d'un tournoi importé, ouverte à tout compte.
export interface TournamentSource {
  id: string
  provider: string
  provider_name: string
  url: string | null
  last_success_at: string | null
  // La dernière tentative a échoué : les données affichées datent du dernier succès.
  stale: boolean
  capabilities: Capabilities
  // Seulement avec `?details=true`.
  snapshot: ExternalSnapshot | null
}

// /external-tournaments : état de synchronisation, réservé aux administrateurs.
export interface ExternalImport {
  id: string
  provider: string
  external_id: string
  name: string
  url: string | null
  tournament_id: string | null
  event_ids: string[]
  state: CompetitionState | null
  capabilities: Capabilities
  last_attempt_at: string | null
  last_success_at: string | null
  next_sync_at: string
  last_error: string | null
  consecutive_failures: number
  stale: boolean
}

export interface ResolvedTournament {
  tournament: ExternalReference
  events: ExternalEventReference[]
  // Identifiant local si ce tournoi est déjà importé.
  already_imported: string | null
}

export interface ImportInput {
  url: string
  event_ids: string[]
  game_id: string
  name?: string
}

// Bornes du serveur (api-public/external.rs).
export const QUERY_MIN = 2
export const QUERY_MAX = 100
export const URL_MAX = 2048
export const EVENTS_MAX = 20
export const NAME_MAX = 128
