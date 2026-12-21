import type { Connector, ExternalImport, ResolvedTournament, TournamentSource } from '@/features/external/types'
import { TOURNAMENT_ID } from './render'

// Deux sources fictives : l'interface ne connaît que leurs capacités.
export const START: Connector = {
  id: 'startgg',
  display_name: 'start.gg',
  capabilities: {
    search: true, url_resolution: true, phases: true, groups: true, matches: true, games: true,
    characters: true, stages: true, seeds: true, standings: true, incremental_sync: true,
  },
}
export const FILES: Connector = {
  id: 'jsonfile',
  display_name: 'Fichier de ligue',
  capabilities: { search: true, url_resolution: true, phases: true, groups: true, matches: true, standings: true },
}

export const SOURCE_ID = '21212121-2121-4121-8121-212121212121'
const ALL = START.capabilities

export const SOURCE: TournamentSource = {
  id: SOURCE_ID,
  provider: 'startgg',
  provider_name: 'start.gg',
  url: 'https://www.start.gg/tournament/genesis-10',
  last_success_at: '2026-11-30T10:00:00Z',
  stale: false,
  capabilities: ALL,
  snapshot: {
    provider: 'startgg',
    external_id: '500',
    slug: 'genesis-10',
    name: 'Genesis 10',
    url: 'https://www.start.gg/tournament/genesis-10',
    starts_at: 1_800_000_000,
    ends_at: null,
    state: 'active',
    events: [
      {
        external_id: '900',
        name: 'Ultimate Singles',
        game: 'Super Smash Bros. Ultimate',
        url: 'https://www.start.gg/tournament/genesis-10/event/ultimate-singles',
        starts_at: null,
        state: 'active',
        entrant_count: 2,
        phases: [
          { external_id: 'p2', name: 'Top 8', order: 2, format: 'double_elimination', state: 'created', groups: [] },
          {
            external_id: 'p1', name: 'Poules', order: 1, format: null, state: 'active',
            groups: [{ external_id: 'g1', label: 'A1', format: null, state: 'active', url: null }],
          },
        ],
        entrants: [
          { external_id: 'e2', name: 'Zoé', seed: null },
          { external_id: 'e1', name: 'Acola', seed: 1 },
        ],
        standings: [
          { entrant_id: 'e2', placement: 2 },
          { entrant_id: 'e1', placement: 1 },
        ],
        matches: [
          {
            external_id: 'm1', phase_id: 'p1', group_id: 'g1', round: 1, round_label: 'Winners Round 1', state: 'completed',
            slots: [{ entrant_id: 'e1', score: 2 }, { entrant_id: 'e2', score: 1 }],
            winner_entrant_id: 'e1', forfeit: false, url: 'https://www.start.gg/set/1',
            games: [
              {
                external_id: 'x1', order: 1, winner_entrant_id: 'e1', stage: 'Battlefield',
                selections: [{ entrant_id: 'e1', character: 'Steve' }, { entrant_id: 'e2', character: null }],
              },
            ],
          },
          {
            external_id: 'm2', phase_id: 'p2', group_id: null, round: null, round_label: null, state: 'pending',
            slots: [{ entrant_id: 'e1', score: null }, { entrant_id: null, score: null }],
            winner_entrant_id: null, forfeit: false, url: null, games: [],
          },
        ],
      },
      {
        external_id: '901', name: 'Doubles', game: null, url: null, starts_at: null, state: 'created', entrant_count: null,
        phases: [], entrants: [], standings: [], matches: [],
      },
    ],
  },
}

export const IMPORT: ExternalImport = {
  id: SOURCE_ID,
  provider: 'startgg',
  external_id: '500',
  name: 'Genesis 10',
  url: SOURCE.url,
  tournament_id: TOURNAMENT_ID,
  event_ids: ['900'],
  state: 'active',
  capabilities: ALL,
  last_attempt_at: '2026-11-30T10:00:00Z',
  last_success_at: '2026-11-30T10:00:00Z',
  next_sync_at: '2026-11-30T10:05:00Z',
  last_error: null,
  consecutive_failures: 0,
  stale: false,
}

export const RESOLVED: ResolvedTournament = {
  tournament: {
    provider: 'jsonfile', external_id: 'ligue', slug: null, name: 'Ligue locale', url: 'https://ligue.example/1',
    starts_at: 1_800_000_000, ends_at: null,
  },
  events: [
    { external_id: 'ev1', name: 'Division 1', game: 'Street Fighter 6', url: null, starts_at: null, state: 'active', entrant_count: 8 },
    { external_id: 'ev2', name: 'Division 2', game: null, url: null, starts_at: null, state: 'created', entrant_count: null },
  ],
  already_imported: null,
}
