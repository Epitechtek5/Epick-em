import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { Connector, ExternalImport, ResolvedTournament } from '@/features/external/types'
import { FILES, IMPORT, RESOLVED, SOURCE, SOURCE_ID, START } from '@/test/external'
import { GAME_A, jsonResponse, renderApp, routeFetch, signInAs, TOURNAMENT_ID } from '@/test/render'
import { SOLO } from '@/test/tournaments'

interface State {
  connectors: Connector[]
  imports: ExternalImport[]
  resolved: ResolvedTournament
  on?: (path: string, method: string, body: unknown) => Response | undefined
}

function server(initial: Partial<State> = {}) {
  const state: State = { connectors: [START, FILES], imports: [IMPORT], resolved: RESOLVED, ...initial }
  const requests: Array<{ path: string; method: string; body: any }> = []
  routeFetch(
    (path, init) => {
      const method = init.method ?? 'GET'
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      requests.push({ path, method, body })
      const custom = state.on?.(path, method, body)
      if (custom) return custom
      if (path === '/connectors') return jsonResponse(200, state.connectors)
      if (path === '/connectors/resolve') return jsonResponse(200, state.resolved)
      if (/^\/connectors\/[^/]+\/tournaments\?/.test(path)) {
        return jsonResponse(200, [
          RESOLVED.tournament,
          { ...RESOLVED.tournament, external_id: 'sans', name: 'Sans adresse', url: null, starts_at: null },
        ])
      }
      if (path.startsWith('/games?')) return jsonResponse(200, [GAME_A])
      if (path === '/external-tournaments?background=true') return jsonResponse(202, { ...IMPORT, name: 'Ligue locale', last_success_at: null })
      if (path === '/external-tournaments') return jsonResponse(200, state.imports)
      if (path === `/external-tournaments/${SOURCE_ID}/sync`) return jsonResponse(200, IMPORT)
      if (path === `/external-tournaments/${SOURCE_ID}`) {
        state.imports = []
        return jsonResponse(204)
      }
      if (path.startsWith(`/tournaments/${TOURNAMENT_ID}/source`)) return jsonResponse(200, { ...SOURCE, last_success_at: null, snapshot: null })
      if (path === `/tournaments/${TOURNAMENT_ID}`) return jsonResponse(200, SOLO)
      return jsonResponse(404, { error: 'not_found' })
    },
    { sources: true },
  )
  return { state, requests }
}

async function openReview() {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Adresse du tournoi'), 'https://ligue.example/1')
  await user.click(screen.getByRole('button', { name: 'Trouver le tournoi' }))
  await user.click(await screen.findByRole('checkbox', { name: /Division 1/ }))
  await user.click(screen.getByRole('combobox', { name: 'Jeu du tournoi' }))
  await user.click(await screen.findByRole('option', { name: GAME_A.name }))
  await user.click(screen.getByRole('button', { name: 'Vérifier l’import' }))
  await screen.findByRole('heading', { name: 'Vérifier l’import' })
  return user
}

describe('Import d’un tournoi externe', () => {
  it('est réservé aux administrateurs', async () => {
    signInAs('user')
    const { requests } = server()
    renderApp('/tournaments/external-import')
    expect(await screen.findByRole('heading', { name: 'Accès réservé aux administrateurs' })).toBeInTheDocument()
    expect(requests).toEqual([])
  })

  it('cherche par nom chez la source choisie et signale ce qui manque', async () => {
    signInAs('admin')
    const { requests } = server()
    renderApp('/tournaments/external-import')
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText('Source'), 'jsonfile')
    const search = screen.getByRole('search', { name: 'Par nom' })
    await user.type(within(search).getByLabelText('Nom du tournoi'), 'l')
    await user.click(within(search).getByRole('button', { name: 'Rechercher' }))
    expect(screen.getByText('La recherche doit contenir entre 2 et 100 caractères.')).toBeInTheDocument()
    await user.type(within(search).getByLabelText('Nom du tournoi'), 'igue')
    await user.click(within(search).getByRole('button', { name: 'Rechercher' }))
    const results = await screen.findByRole('list', { name: 'Tournois trouvés' })
    expect(requests.some(({ path }) => path === '/connectors/jsonfile/tournaments?q=ligue')).toBe(true)
    expect(within(results).getByText('Aucune adresse d’import fournie')).toBeInTheDocument()
    await user.click(within(results).getByRole('button', { name: 'Choisir Ligue locale' }))
    expect(await screen.findByRole('heading', { name: 'Ligue locale' })).toBeInTheDocument()
    expect(screen.getByText('Source : Fichier de ligue')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Division 2.*Non fourni/ })).toBeInTheDocument()
  })

  it('exige au moins une épreuve et un jeu', async () => {
    signInAs('admin')
    server()
    renderApp('/tournaments/external-import')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Trouver le tournoi' }))
    expect(screen.getByText('Indiquez l’adresse du tournoi (2048 caractères au plus).')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Adresse du tournoi'), 'https://ligue.example/1')
    await user.click(screen.getByRole('button', { name: 'Trouver le tournoi' }))
    await user.click(await screen.findByRole('button', { name: 'Vérifier l’import' }))
    expect(screen.getByText('Choisissez entre 1 et 20 épreuves de ce tournoi.')).toBeInTheDocument()
    expect(screen.getByText('Choisissez un jeu existant.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirmer l’import' })).not.toBeInTheDocument()
  })

  it('aperçu des données disponibles et non prises en charge, puis import et résultat', async () => {
    signInAs('admin')
    const { requests } = server()
    renderApp('/tournaments/external-import')
    const user = await openReview()
    const events = screen.getByRole('list', { name: 'Épreuves choisies' })
    expect(within(events).getByText('Division 1')).toBeInTheDocument()
    expect(within(events).queryByText('Division 2')).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Données que Fichier de ligue peut fournir' })).getByText('matchs')).toBeInTheDocument()
    const missing = screen.getByRole('list', { name: 'Données que Fichier de ligue ne prend pas en charge' })
    expect(within(missing).getByText('personnages')).toBeInTheDocument()
    expect(requests.some(({ path }) => path.startsWith('/external-tournaments'))).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Confirmer l’import' }))
    expect(await screen.findByText(/Import en cours : les participants/)).toBeInTheDocument()
    expect(requests.find(({ path }) => path.startsWith('/external-tournaments'))?.body).toEqual({
      url: 'https://ligue.example/1',
      event_ids: ['ev1'],
      game_id: GAME_A.id,
    })
  })

  it.each([
    [409, 'already_imported', 'Ce tournoi est déjà importé.'],
    [409, 'tournament_name_taken', 'Un tournoi de ce jeu porte déjà ce nom : indiquez un autre nom affiché.'],
    [503, 'external_unavailable', 'La source est momentanément indisponible ou limite les requêtes. Réessayez plus tard.'],
  ])('explique un import refusé (%i %s) et garde les choix', async (status, error, message) => {
    signInAs('admin')
    server({ on: (path) => (path.startsWith('/external-tournaments') ? jsonResponse(status, { error }) : undefined) })
    renderApp('/tournaments/external-import')
    const user = await openReview()
    await user.click(screen.getByRole('button', { name: 'Confirmer l’import' }))
    expect(await screen.findByText(message)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Modifier les choix' }))
    expect(screen.getByRole('checkbox', { name: /Division 1/ })).toBeChecked()
  })

  it('un tournoi déjà importé mène à sa fiche', async () => {
    signInAs('admin')
    server({ resolved: { ...RESOLVED, already_imported: TOURNAMENT_ID } })
    renderApp('/tournaments/external-import')
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Adresse du tournoi'), 'https://ligue.example/1')
    await user.click(screen.getByRole('button', { name: 'Trouver le tournoi' }))
    expect(await screen.findByRole('link', { name: 'Voir le tournoi' })).toHaveAttribute('href', `/tournaments/${TOURNAMENT_ID}`)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('n’affiche que ce que les sources permettent', async () => {
    signInAs('admin')
    server({ connectors: [{ ...FILES, capabilities: { url_resolution: true } }] })
    const { unmount } = renderApp('/tournaments/external-import')
    expect(await screen.findByLabelText('Adresse du tournoi')).toBeInTheDocument()
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    unmount()
    server({ connectors: [] })
    renderApp('/tournaments/external-import')
    expect(await screen.findByText('Aucune source externe n’est configurée sur ce serveur.')).toBeInTheDocument()
  })
})

describe('Imports externes', () => {
  it('montre la fraîcheur et l’erreur de la source, synchronise et supprime après confirmation', async () => {
    signInAs('admin')
    const { requests, state } = server({
      imports: [{ ...IMPORT, stale: true, last_error: 'limite de requêtes de la source', consecutive_failures: 2 }],
    })
    renderApp('/tournaments/external-imports')
    expect(await screen.findByText(/Source indisponible : les données/)).toBeInTheDocument()
    expect(screen.getByText(/limite de requêtes de la source/)).toBeInTheDocument()
    expect(await screen.findByText('Importé depuis start.gg')).toBeInTheDocument()
    const user = userEvent.setup()
    state.imports = [IMPORT]
    await user.click(screen.getByRole('button', { name: 'Synchroniser Genesis 10' }))
    expect(await screen.findByText('Données à jour.')).toBeInTheDocument()
    expect(await screen.findByText('Données à jour lors de la dernière synchronisation.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Supprimer l’import de Genesis 10' }))
    expect(requests.some(({ method }) => method === 'DELETE')).toBe(false)
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Supprimer l’import' }))
    expect(await screen.findByText('Aucun tournoi externe importé.')).toBeInTheDocument()
    expect(requests.some(({ method, path }) => method === 'DELETE' && path === `/external-tournaments/${SOURCE_ID}`)).toBe(true)
  })

  it('signale une synchronisation déjà en cours', async () => {
    signInAs('admin')
    server({ on: (path) => (path.endsWith('/sync') ? jsonResponse(409, { error: 'sync_in_progress' }) : undefined) })
    renderApp('/tournaments/external-imports')
    await userEvent.click(await screen.findByRole('button', { name: 'Synchroniser Genesis 10' }))
    expect(await screen.findByText('Une synchronisation est déjà en cours. Réessayez dans un instant.')).toBeInTheDocument()
  })

  it('un premier import en cours ne se relance pas', async () => {
    signInAs('admin')
    server({ imports: [{ ...IMPORT, last_success_at: null, state: null }] })
    renderApp('/tournaments/external-imports')
    await waitFor(async () => expect(await screen.findByRole('button', { name: 'Synchroniser Genesis 10' })).toBeDisabled())
    expect(screen.getByText(/Import en cours : les participants/)).toBeInTheDocument()
  })
})
