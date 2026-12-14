import type { BracketMatch, BracketPick, BracketSlot } from './types'

// Choix du tableau, par match : vainqueur pronostiqué.
export type BracketPicks = Record<string, string>

export interface BracketRow {
  match: BracketMatch
  // Participants de chaque emplacement d'après les choix précédents (undefined : pas encore connu).
  choices: Array<string | undefined>
  winner: string | undefined
  // Un seul emplacement occupé : exemption, propagée sans choix.
  bye: boolean
}

export function savedBracketPicks(matches: readonly BracketMatch[]): BracketPicks {
  return Object.fromEntries(matches.flatMap(({ id, winner_id }) => (winner_id ? [[id, winner_id]] : [])))
}

// Déroule le tableau dans l'ordre du serveur (un match après ceux qui l'alimentent) : vainqueurs
// et perdants pronostiqués remplissent les emplacements suivants. Un choix devenu impossible
// (participant qui n'atteint plus ce match) est ignoré.
export function resolveBracketDraft(matches: readonly BracketMatch[], draft: BracketPicks) {
  const results = new Map<string, { winner?: string; loser?: string }>()
  const picks: BracketPick[] = []
  let total = 0
  const resolve = (slot: BracketSlot) => {
    if (!slot) return undefined
    if ('participant_id' in slot) return slot.participant_id
    return results.get(slot.match_id)?.[slot.result]
  }
  const rows: BracketRow[] = matches.map((match) => {
    const choices = match.slots.map(resolve)
    const bye = match.slots.filter(Boolean).length === 1
    const picked = draft[match.id]
    const winner = bye ? choices.find(Boolean) : choices.every(Boolean) && picked !== undefined && choices.includes(picked) ? picked : undefined
    if (!bye) {
      total += 1
      if (winner) picks.push({ match_id: match.id, winner_id: winner })
    }
    const loser = bye || !winner ? undefined : choices.find((id) => id !== winner)
    results.set(match.id, { winner, loser })
    return { match, choices, winner, bye }
  })
  return { rows, picks, total }
}

// Nouveau choix : les choix en aval devenus impossibles tombent.
export function updateBracketDraft(matches: readonly BracketMatch[], draft: BracketPicks, matchId: string, participantId: string): BracketPicks {
  const { picks } = resolveBracketDraft(matches, { ...draft, [matchId]: participantId })
  return Object.fromEntries(picks.map(({ match_id, winner_id }) => [match_id, winner_id]))
}

// Rondes dans l'ordre du serveur : tableau (principal, perdants, grande finale) puis numéro.
export function groupByRound(rows: readonly BracketRow[]): Array<{ key: string; rows: BracketRow[] }> {
  const groups = new Map<string, BracketRow[]>()
  for (const row of rows) {
    const key = `${row.match.bracket ?? ''}:${row.match.round ?? ''}`
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return [...groups].map(([key, grouped]) => ({ key, rows: grouped }))
}
