import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'

import type { DashboardSnapshot } from '@/features/dashboard/types'
import type { Match } from '@/features/matches/types'
import type { Tournament } from '@/features/tournaments/types'
import { ELIM_GROUPS, ELIM_ONGOING, FINAL_ID, makeMatch, participant, SEMI_1_ID, SEMI_2_ID } from '@/test/matches'
import { jsonResponse, renderApp, routeFetch, signInAs, TT_MINE, userResponse } from '@/test/render'
import { P_BOB, P_ME, SOLO } from '@/test/tournaments'
import { FakeWebSocket } from '@/test/websocket'

const ONGOING: Tournament = { ...SOLO, status: 'ongoing', name: 'LAN Hiver' }
const OTHER: Tournament = { ...SOLO, id: '12121212-1212-4212-8212-121212121212', status: 'finished', name: 'Coupe d’automne' }

// Tableau à 3 matchs : une demi-finale jouée par alice et bob, l'autre en cours, la finale à venir.
function bracket(): Match[] {
  return [
    makeMatch({
      id: SEMI_1_ID,
      step_id: ELIM_ONGOING.id,
      group_id: null,
      round: 1,
      next_match_id: FINAL_ID,
      status: 'ongoing',
      participants: [participant(SEMI_1_ID, P_ME.id), participant(SEMI_1_ID, P_BOB.id)],
    }),
    makeMatch({ id: SEMI_2_ID, step_id: ELIM_ONGOING.id, group_id: null, round: 1, next_match_id: FINAL_ID, participants: [] }),
    makeMatch({ id: FINAL_ID, step_id: ELIM_ONGOING.id, group_id: null, round: 2, participants: [] }),
  ]
}

function snapshot(tournament: Tournament, matches: Match[]): DashboardSnapshot {
  return {
    generated_at: '2026-12-16T18:00:00Z',
    tournament: { id: tournament.id, name: tournament.name, status: tournament.status },
    steps: [{ ...ELIM_ONGOING, groups: ELIM_GROUPS, matches }],
    matches: {
      current: matches.filter((match) => match.status === 'ongoing'),
      upcoming: matches.filter((match) => match.status === 'scheduled'),
      finished: matches.filter((match) => match.status === 'finished'),
    },
    pick_splits: [],
    leaderboards: { overall: [], tournament: [], group: null },
    questions: [],
  }
}

const finish = (matches: Match[], winner: string, loser: string, points: [number, number]) =>
  matches.map((match) =>
    match.id === SEMI_1_ID
      ? {
          ...match,
          status: 'finished' as const,
          ended_at: '2026-12-16T18:30:00Z',
          participants: [
            participant(SEMI_1_ID, winner, { points: points[0], rank: 1, result: 'win' as const }),
            participant(SEMI_1_ID, loser, { points: points[1], rank: 2, result: 'loss' as const }),
          ],
        }
      : match,
  )

function server() {
  const state = { matches: bracket(), dashboards: 0 }
  routeFetch((path) => {
    const user = userResponse(path)
    if (user) return user
    const [route] = path.split('?')
    if (route === '/tournaments') return jsonResponse(200, [OTHER, ONGOING])
    if (route === `/tournaments/${ONGOING.id}/dashboard`) {
      state.dashboards += 1
      return jsonResponse(200, snapshot(ONGOING, state.matches))
    }
    if (route === `/tournaments/${OTHER.id}/dashboard`) return jsonResponse(200, { ...snapshot(OTHER, []), steps: [] })
    if (route === `/tournaments/${ONGOING.id}`) return jsonResponse(200, ONGOING)
    if (route === `/tournaments/${OTHER.id}`) return jsonResponse(200, OTHER)
    if (route.endsWith('/participants')) return jsonResponse(200, [P_ME, P_BOB])
    if (route.endsWith('/teams')) return jsonResponse(200, [TT_MINE])
    return jsonResponse(404, { error: 'not_found' })
  })
  return state
}

const feedSection = (name: RegExp) => screen.getByRole('region', { name })

describe('Écran en direct (/live)', () => {
  beforeEach(() => signInAs('user'))

  it('rafraîchit le fil et le tableau après deux résultats et une correction, sans recharger', async () => {
    const state = server()
    renderApp('/live')

    // Le tournoi en cours est choisi par défaut.
    expect(await screen.findByRole('combobox', { name: 'Tournoi affiché' })).toHaveValue(ONGOING.id)
    const current = await screen.findByRole('region', { name: /^En cours/ })
    expect(await within(current).findByText('alice')).toBeInTheDocument()
    expect(within(feedSection(/^Derniers résultats/)).getByText('Aucun résultat pour le moment.')).toBeInTheDocument()

    FakeWebSocket.last.accept()
    await waitFor(() => expect(screen.getByText('En direct')).toBeInTheDocument())
    const before = state.dashboards

    // Premier résultat : alice gagne la demi-finale.
    state.matches = finish(state.matches, P_ME.id, P_BOB.id, [12, 3])
    FakeWebSocket.last.event(`tournament:${ONGOING.id}`, 'tournament.updated', { tournament_id: ONGOING.id })
    const finished = feedSection(/^Derniers résultats/)
    expect(await within(finished).findByText('12')).toBeInTheDocument()
    expect(within(feedSection(/^En cours/)).getByText('Aucun match en cours.')).toBeInTheDocument()

    // Second résultat : l'autre demi-finale se joue et se termine.
    state.matches = state.matches.map((match) =>
      match.id === SEMI_2_ID
        ? {
            ...match,
            status: 'finished' as const,
            ended_at: '2026-12-16T18:40:00Z',
            participants: [participant(SEMI_2_ID, P_BOB.id, { points: 7, rank: 1, result: 'win' as const })],
          }
        : match,
    )
    FakeWebSocket.last.event(`tournament:${ONGOING.id}`, 'tournament.updated', { tournament_id: ONGOING.id })
    expect(await within(feedSection(/^Derniers résultats/)).findByText('7')).toBeInTheDocument()

    // Correction : bob gagne finalement la première demi-finale.
    state.matches = finish(state.matches, P_BOB.id, P_ME.id, [9, 4])
    FakeWebSocket.last.event(`tournament:${ONGOING.id}`, 'leaderboard.updated', { tournament_id: ONGOING.id })
    expect(await within(feedSection(/^Derniers résultats/)).findByText('9')).toBeInTheDocument()
    expect(within(feedSection(/^Derniers résultats/)).queryByText('12')).not.toBeInTheDocument()
    // Le tableau suit : le match 1 nomme bob vainqueur.
    const canvas = screen.getByRole('region', { name: /tableau/i })
    expect(within(canvas).getByRole('link', { name: /Match 1 .*bob, rang 1/ })).toBeInTheDocument()
    expect(state.dashboards).toBeGreaterThanOrEqual(before + 3)
  })

  it('se pilote au clavier : suivre un résultat, changer de tournoi, entrer et sortir du plein écran', async () => {
    server()
    const user = userEvent.setup()
    renderApp(`/live?tournament=${ONGOING.id}`)
    await screen.findByRole('region', { name: /^En cours/ })

    // Suivre le match en cours dans le tableau : le focus va sur sa carte.
    await user.click(await screen.findByRole('button', { name: /Voir le match 1 de l’étape 2 dans le tableau/ }))
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-match-id', SEMI_1_ID))

    // Liste par ronde, équivalent du tableau graphique.
    await user.click(screen.getByRole('button', { name: 'Liste par ronde' }))
    expect(screen.getByRole('heading', { name: 'Tour 1' })).toBeInTheDocument()

    // Plein écran : le bouton garde le focus, Échap en sort.
    const toggle = screen.getByRole('button', { name: 'Plein écran' })
    toggle.focus()
    await user.keyboard('{Enter}')
    const exit = screen.getByRole('button', { name: 'Quitter le plein écran' })
    expect(exit).toHaveAttribute('aria-pressed', 'true')
    expect(exit).toHaveFocus()
    expect(screen.getByRole('heading', { level: 1, name: 'LAN Hiver' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Plein écran' })).toHaveAttribute('aria-pressed', 'false')

    // Changer de tournoi au clavier.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tournoi affiché' }), OTHER.id)
    expect(await screen.findByText('Aucune étape pour ce tournoi.', {}, { timeout: 2000 })).not.toBeNull()
  })

  it('ne présente aucune violation axe-core, en fenêtre comme en plein écran', async () => {
    server()
    const user = userEvent.setup()
    renderApp(`/live?tournament=${ONGOING.id}`)
    await screen.findByRole('region', { name: /^En cours/ })
    await screen.findAllByText('alice')
    const violations = async () =>
      (
        await axe.run(document.body, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations.map((violation) => ({ rule: violation.id, nodes: violation.nodes.map((node) => node.target.join(' ')) }))
    expect(await violations()).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Plein écran' }))
    await user.click(screen.getByRole('button', { name: 'Liste par ronde' }))
    expect(await violations()).toEqual([])
  })
})
