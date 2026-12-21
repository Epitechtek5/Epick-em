import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, vi } from 'vitest'

import type { TournamentSource } from '@/features/external/types'
import { IMPORT, SOURCE, SOURCE_ID } from '@/test/external'
import { BOB, CAROL, GAME_A, jsonResponse, ME, renderApp, routeFetch, signInAs, TOURNAMENT_ID, userResponse } from '@/test/render'
import { ELIM_GROUPS, ELIM_ONGOING, elimBracket, SEMI_1_ID } from '@/test/matches'
import { P_BOB, P_ME, SOLO } from '@/test/tournaments'

const IMPORTED = { ...SOLO, name: 'Genesis 10', description: 'Importé depuis start.gg : https://…', status: 'ongoing' as const }
const ACOLA = { ...P_ME, user_id: null, tournament_team_id: null, external_id: '900:e1', display_name: 'Acola' }
const ZOE = { ...P_BOB, user_id: null, external_id: '900:e2', display_name: 'Zoé' }

interface State {
  source: TournamentSource | null
  sourceStatus: number
  name: string
}

function server(initial: Partial<State> = {}) {
  const state: State = { source: SOURCE, sourceStatus: 200, name: IMPORTED.name, ...initial }
  const requests: string[] = []
  const matches = elimBracket().map((match) => ({
    ...match,
    participants: match.participants.map((row, index) => ({ ...row, points: index === 0 ? 1 : 0, stats: match.id === SEMI_1_ID ? { score: index === 0 ? 3 : 2 } : {} })),
  }))
  routeFetch(
    (path, init) => {
      const method = init.method ?? 'GET'
      requests.push(`${method} ${path}`)
      const user = userResponse(path)
      if (user) return user
      const base = `/tournaments/${TOURNAMENT_ID}`
      const steps = `${base}/steps/${ELIM_ONGOING.id}`
      if (path.startsWith(`${base}/source`)) {
        if (state.sourceStatus !== 200) return jsonResponse(state.sourceStatus, { error: 'internal' })
        if (!state.source) return jsonResponse(404, { error: 'not_found' })
        return jsonResponse(200, path.includes('details=true') ? state.source : { ...state.source, snapshot: null })
      }
      if (path === `/external-tournaments/${SOURCE_ID}/sync`) {
        const updated = { ...SOURCE, last_success_at: '2026-11-30T11:00:00Z' }
        state.source = updated
        state.name = 'Genesis 10 (final)'
        return jsonResponse(200, { ...IMPORT, last_success_at: updated.last_success_at })
      }
      if (path === base) return jsonResponse(200, { ...IMPORTED, name: state.name })
      if (path === `${base}/access`) {
        return jsonResponse(200, { role: null, global_admin: true, can_manage: true, can_referee: true, can_assign_roles: true, can_duplicate: true })
      }
      if (path.startsWith('/tournaments?')) return jsonResponse(200, [IMPORTED])
      if (path.startsWith('/games?')) return jsonResponse(200, [GAME_A])
      if (path === `/games/${GAME_A.id}`) return jsonResponse(200, GAME_A)
      if (path === `/games/${GAME_A.id}/stats`) return jsonResponse(200, [])
      if (path.startsWith(`${base}/participants?`)) return jsonResponse(200, [ACOLA, ZOE])
      if (path.startsWith(`${base}/teams?`)) return jsonResponse(200, [])
      if (path.startsWith('/users')) return jsonResponse(200, [ME, BOB, CAROL])
      if (path === `${base}/scoring-rules`) return jsonResponse(200, [])
      if (path === `${base}/ranking`) return jsonResponse(200, [])
      if (path === `${base}/steps`) return jsonResponse(200, [ELIM_ONGOING])
      if (path === `${steps}/ranking`) return jsonResponse(200, ELIM_GROUPS)
      if (path.startsWith(`${steps}/matches?`) || path === `${steps}/matches`) return jsonResponse(200, matches)
      if (path === `${steps}/matches/${SEMI_1_ID}`) return jsonResponse(200, matches[0])
      return jsonResponse(404, { error: 'not_found' })
    },
    { sources: true },
  )
  return { state, requests }
}

const STEP = `/tournaments/${TOURNAMENT_ID}/steps/${ELIM_ONGOING.id}`
const heading = () => screen.findByRole('heading', { level: 1, name: 'Genesis 10' })

afterEach(() => vi.useRealTimers())

describe('Tournoi importé : fiche', () => {
  it('montre la source, l’original, la fraîcheur et aucune action de gestion', async () => {
    signInAs('admin')
    server()
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    const banner = screen.getByRole('region', { name: 'Source du tournoi' })
    expect(within(banner).getByText('Importé depuis start.gg')).toBeInTheDocument()
    expect(within(banner).getByText('Lecture seule')).toBeInTheDocument()
    expect(within(banner).getByText('Source disponible')).toBeInTheDocument()
    expect(within(banner).getByText(/Dernière synchronisation réussie/)).toBeInTheDocument()
    const link = within(banner).getByRole('link', { name: /Voir sur start.gg/ })
    expect(link).toHaveAttribute('href', SOURCE.url)
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(await screen.findByRole('link', { name: /Voir l’étape/ })).toBeInTheDocument()
    for (const name of ['Modifier le tournoi', 'Équipes du tournoi', 'Ajouter une étape']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument()
    }
    for (const name of ['Dupliquer', 'Supprimer le tournoi', 'S’inscrire', 'Désigner']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    // Fin non fournie par la source : écrite, jamais remplacée par une date locale.
    expect(screen.getByText(/Fin.*Non fourni/)).toBeInTheDocument()
    expect(screen.queryByText(IMPORTED.description)).not.toBeInTheDocument()
  })

  it('affiche phases, têtes de série, classement, matchs et parties de chaque épreuve', async () => {
    signInAs('user')
    server()
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    const user = userEvent.setup()
    const section = within(await screen.findByRole('region', { name: 'La compétition' }))
    const phases = within(section.getByRole('list', { name: 'Phases' })).getAllByRole('heading')
    expect(phases.map((item) => item.textContent)).toEqual(['Poules', 'Top 8'])
    expect(section.getByText('Groupe A1')).toBeInTheDocument()
    // L'épreuve garde sa page d'origine, même quand ses données viennent d'un rejeu (source jsonfile).
    expect(section.getByRole('link', { name: /Page d’origine/ })).toHaveAttribute(
      'href',
      'https://www.start.gg/tournament/genesis-10/event/ultimate-singles',
    )

    await user.click(section.getByRole('button', { name: 'Participants' }))
    expect(section.getByText('Tête de série 1')).toBeInTheDocument()
    expect(section.getByText('Tête de série non fournie')).toBeInTheDocument()
    await user.type(section.getByLabelText('Filtrer par participant'), 'zoe')
    expect(section.queryByText('Acola')).not.toBeInTheDocument()

    await user.click(section.getByRole('button', { name: 'Classement' }))
    expect(section.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Acola', 'Zoé'])

    await user.click(section.getByRole('button', { name: 'Matchs' }))
    expect(section.getByText('Winners Round 1')).toBeInTheDocument()
    await user.click(section.getByText('Parties (1)'))
    expect(section.getByText(/Battlefield/)).toBeInTheDocument()
    expect(section.getByText(/Steve/)).toBeInTheDocument()
    expect(section.getByText(/Zoé : Non fourni/)).toBeInTheDocument()
    await user.selectOptions(section.getByLabelText('Phase'), 'p2')
    expect(section.queryByText('Winners Round 1')).not.toBeInTheDocument()
    expect(section.getByText('À déterminer')).toBeInTheDocument()

    await user.selectOptions(section.getByLabelText('Épreuve'), '901')
    expect(section.getByText('La source n’a pas fourni ces informations.')).toBeInTheDocument()
  })

  it('signale les données que la source ne fournit pas', async () => {
    signInAs('user')
    server({ source: { ...SOURCE, capabilities: { ...SOURCE.capabilities, characters: false, stages: false } } })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    expect(await screen.findByText('Non fourni par la source : personnages, cartes.')).toBeInTheDocument()
  })

  it('pagine les grands instantanés', async () => {
    signInAs('user')
    const entrants = Array.from({ length: 30 }, (_, index) => ({ external_id: `n${index}`, name: `Joueur ${index + 1}`, seed: index + 1 }))
    const snapshot = SOURCE.snapshot!
    server({ source: { ...SOURCE, snapshot: { ...snapshot, events: [{ ...snapshot.events[0], entrants }] } } })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Participants' }))
    expect(screen.queryByText('Joueur 30')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Page suivante' }))
    expect(screen.getByText('Joueur 30')).toBeInTheDocument()
    expect(screen.getByText('Page 2 sur 2')).toBeInTheDocument()
  })
})

describe('Tournoi importé : synchronisation', () => {
  it('source indisponible : données en cache affichées et annoncées', async () => {
    signInAs('user')
    server({ source: { ...SOURCE, stale: true } })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    expect(screen.getByText('Source indisponible')).toBeInTheDocument()
    expect(screen.getByText(/start.gg ne répond pas/)).toBeInTheDocument()
    expect(screen.getByText('Groupe A1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Synchroniser' })).not.toBeInTheDocument()
  })

  it('un administrateur synchronise : la page relit ses données sans se vider', async () => {
    signInAs('admin')
    const { requests } = server()
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    await userEvent.click(screen.getByRole('button', { name: 'Synchroniser' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Genesis 10 (final)' })).toBeInTheDocument()
    expect(screen.getByText('Données à jour.')).toBeInTheDocument()
    expect(requests.filter((request) => request.includes('/sync'))).toHaveLength(1)
  })

  it('premier import en cours : surveillé jusqu’aux premières données', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    signInAs('user')
    const { state } = server({ source: { ...SOURCE, last_success_at: null, snapshot: null } })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    expect(await screen.findByText(/Import en cours : les participants/)).toBeInTheDocument()
    state.source = SOURCE
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await heading()
    expect(screen.queryByText(/Import en cours : les participants/)).not.toBeInTheDocument()
  })

  it('un tournoi local n’est pas surveillé et garde ses actions', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    signInAs('admin')
    const { requests } = server({ source: null })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    expect(await screen.findByRole('link', { name: 'Modifier le tournoi' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Source du tournoi' })).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(requests.filter((request) => request.includes('/source'))).toHaveLength(1)
  })

  it('une relecture en échec garde les données déjà chargées', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    signInAs('user')
    const { state } = server()
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    state.sourceStatus = 503
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(await screen.findByText(/Les données déjà chargées restent affichées/)).toBeInTheDocument()
    expect(screen.getByText('Groupe A1')).toBeInTheDocument()
  })

  it('origine inconnue : consultation permise, aucune écriture proposée', async () => {
    signInAs('admin')
    const { state } = server({ sourceStatus: 500 })
    renderApp(`/tournaments/${TOURNAMENT_ID}`)
    await heading()
    expect(screen.getByText(/L’origine de ce tournoi n’a pas pu être vérifiée/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Modifier le tournoi' })).not.toBeInTheDocument()
    state.sourceStatus = 200
    state.source = null
    await userEvent.click(screen.getAllByRole('button', { name: 'Réessayer' })[0])
    expect(await screen.findByRole('link', { name: 'Modifier le tournoi' })).toBeInTheDocument()
  })
})

describe('Tournoi importé : étapes, matchs et écrans d’écriture', () => {
  it.each([
    `/tournaments/${TOURNAMENT_ID}/edit`,
    `/tournaments/${TOURNAMENT_ID}/steps/new`,
    `${STEP}/edit`,
    `${STEP}/matches/new`,
    `${STEP}/matches/${SEMI_1_ID}/edit`,
    `/tournaments/${TOURNAMENT_ID}/teams/new`,
    `/tournaments/${TOURNAMENT_ID}/teams/copy`,
  ])('%s est fermé', async (route) => {
    signInAs('admin')
    server()
    renderApp(route)
    expect(await screen.findByText('Cette compétition est gérée par sa source et ne peut pas être modifiée ici.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Retour au tournoi' })).toHaveAttribute('href', `/tournaments/${TOURNAMENT_ID}`)
    expect(document.querySelector('main form')).toBeNull()
  })

  it('étape : groupes et matchs de la source, sans règles ni déroulement locaux', async () => {
    signInAs('admin')
    server()
    renderApp(STEP)
    expect((await screen.findAllByText('Acola')).length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: 'Source du tournoi' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Points' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Déroulement' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Programmer un match|Modifier l’étape/ })).not.toBeInTheDocument()
  })

  it('tableau : scores de la source', async () => {
    signInAs('user')
    server()
    renderApp(`${STEP}/bracket`)
    await waitFor(() => expect(screen.getByRole('link', { name: /Acola.*Score 3/ })).toBeInTheDocument())
    expect(screen.getByRole('link', { name: /Zoé.*Score 2/ })).toBeInTheDocument()
  })

  it('match : scores en lecture seule, sans saisie ni litige', async () => {
    signInAs('admin')
    const { requests } = server()
    renderApp(`${STEP}/matches/${SEMI_1_ID}`)
    const row = (await screen.findByRole('rowheader', { name: /Acola/ })).closest('tr')!
    expect(within(row).getByText('3')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Score' })).toBeInTheDocument()
    expect(requests.some((request) => request.includes('/workflow'))).toBe(false)
    expect(document.querySelector('main form')).toBeNull()
  })

  it('catalogue : pastille de la source', async () => {
    signInAs('admin')
    server()
    renderApp('/tournaments')
    expect(await screen.findByText('Importé depuis start.gg')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Imports externes' })).toHaveAttribute('href', '/tournaments/external-imports')
  })
})
