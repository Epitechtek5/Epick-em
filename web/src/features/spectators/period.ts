// Période d'un classement de groupe, dans l'URL (`period`) : tous les tournois, une saison
// (`season:<id>`) ou un tournoi (`tournament:<id>`).
export function parsePeriod(raw: string | null): { tournamentId?: string; seasonId?: string } {
  if (raw?.startsWith('season:')) return { seasonId: raw.slice('season:'.length) }
  if (raw?.startsWith('tournament:')) return { tournamentId: raw.slice('tournament:'.length) }
  return {}
}
