import type { ComponentProps } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { apiRequest, ApiError } from '@/lib/api/client'
import { MatchWorkflowPanel } from './MatchWorkflowPanel'
import { makeMatch, participant } from '@/test/matches'
import type { WorkflowView } from '@/features/matches/workflow-types'

vi.mock('@/lib/api/client', async (original) => ({
  ...(await original<typeof import('@/lib/api/client')>()),
  apiRequest: vi.fn(),
}))
const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'
const match = makeMatch({
  participants: [participant('match', alice), participant('match', bob)],
})
let view: WorkflowView
const draw = (overrides: Partial<ComponentProps<typeof MatchWorkflowPanel>> = {}) =>
  render(
    <MatchWorkflowPanel
      tournamentId="tournament"
      match={match}
      identity={(id) => ({ name: id === alice ? 'Alice' : 'Bob' })}
      onChanged={vi.fn()}
      stats={[]}
      {...overrides}
    />,
  )
beforeEach(() => {
  vi.clearAllMocks()
  view = {
    participant_id: bob,
    can_manage: false,
    workflow: {
      revision: 1,
      schedule: {
        scheduled_at: null,
        duration_minutes: null,
        venue: null,
        station: null,
        called_at: null,
        delay_minutes: 0,
      },
      attendance: {},
      disputes: [],
      history: [],
      submissions: [
        {
          id: 'report',
          actor_id: alice,
          participant_id: alice,
          status: 'pending',
          results: [
            { participant_id: alice, rank: 1, stats: {} },
            { participant_id: bob, rank: 2, stats: {} },
          ],
          games: [],
          confirmations: { [alice]: alice },
          created_at: '',
        },
      ],
    },
  }
  vi.mocked(apiRequest).mockResolvedValue(view)
})

it('keeps the operation identifier when retrying a failed confirmation', async () => {
  const user = userEvent.setup()
  draw()
  const confirm = await screen.findByRole('button', {
    name: 'Confirmer ces résultats',
  })
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'))
  await user.click(confirm)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Votre saisie est conservée',
  )
  await user.click(confirm)
  await waitFor(() =>
    expect(
      vi.mocked(apiRequest).mock.calls.filter(([, o]) => o?.method === 'POST'),
    ).toHaveLength(2),
  )
  const writes = vi
    .mocked(apiRequest)
    .mock.calls.filter(([, o]) => o?.method === 'POST')
  expect(writes[0][1]?.body).toEqual(writes[1][1]?.body)
  expect(writes[0][1]?.body).toMatchObject({
    revision: 1,
    action: { kind: 'confirm', submission_id: 'report' },
  })
})

it('does not allow the reporter to confirm their own submission', async () => {
  view.participant_id = alice
  draw()
  await screen.findByText('Déclaration 1 · Alice')
  expect(
    screen.queryByRole('button', { name: 'Confirmer ces résultats' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Valider les résultats' }),
  ).not.toBeInTheDocument()
})

it('hides private workflows when the server denies access', async () => {
  vi.mocked(apiRequest).mockRejectedValue(
    new ApiError(403, { error: 'forbidden' }),
  )
  const { container } = draw()
  await waitFor(() => expect(container).toBeEmptyDOMElement())
})

const button = (name: string) => screen.getByRole('button', { name })

function lastMutation() {
  const post = vi.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === 'POST').at(-1)
  expect(post).toBeDefined()
  return { path: post![0], body: post![1]?.body }
}

it('plans a round from the scheduled match and checks the requested date, duration and station', async () => {
  view.can_manage = true
  const user = userEvent.setup()
  draw()
  await user.click(await screen.findByRole('button', { name: 'Planning et présence' }))
  fireEvent.change(screen.getByLabelText('Date et heure de début'), { target: { value: '2027-01-03T09:00' } })
  await user.type(screen.getByLabelText('Durée (minutes)'), '1441')
  expect(button('Enregistrer')).toBeDisabled()
  await user.clear(screen.getByLabelText('Durée (minutes)'))
  await user.type(screen.getByLabelText('Durée (minutes)'), '45')
  await user.type(screen.getByLabelText('Lieu'), ' Salle A ')
  await user.type(screen.getByLabelText('Terrain / poste'), ' 2 ')
  await user.click(button('Appliquer à cette ronde'))
  expect(lastMutation()).toEqual({
    path: `/tournaments/tournament/steps/${match.step_id}/rounds/1/schedule`,
    body: { operation_id: expect.any(String), scheduled_at: new Date('2027-01-03T09:00').toISOString(),
      duration_minutes: 45, venue: 'Salle A', station: '2' },
  })
})

it('requires a reason and explicit confirmation for a forfeit', async () => {
  view.can_manage = true
  const user = userEvent.setup()
  draw()
  await user.click(await screen.findByRole('button', { name: 'Planning et présence' }))
  expect(screen.getAllByRole('option', { name: 'Forfait' })[0]).toBeDisabled()
  await user.type(screen.getByLabelText('Motif obligatoire'), 'Absent à l’appel')
  const confirm = vi.spyOn(window, 'confirm')
  try {
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true)
    await user.selectOptions(screen.getByLabelText('Alice'), 'forfeit')
    expect(vi.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0)
    await user.selectOptions(screen.getByLabelText('Alice'), 'forfeit')
    expect(lastMutation().body).toMatchObject({
      revision: 1, action: { kind: 'attendance', participant_id: alice, status: 'forfeit', reason: 'Absent à l’appel' },
    })
  } finally { confirm.mockRestore() }
})

it('rejects empty evidence and attaches only retained files to a participant dispute', async () => {
  const user = userEvent.setup()
  draw()
  await user.click(await screen.findByRole('button', { name: 'Contester ces résultats' }))
  const fileInput = screen.getByLabelText('Joindre une preuve')
  await user.upload(fileInput, new File([], 'empty.pdf', { type: 'application/pdf' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Choisissez un fichier')
  expect(vi.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(0)
  const evidence = new File(['report'], 'report.pdf', { type: 'application/pdf' })
  await user.upload(fileInput, evidence)
  await user.click(await screen.findByRole('button', { name: 'report.pdf ×' }))
  const screenshot = new File(['image'], 'score.png', { type: 'image/png' })
  await user.upload(fileInput, screenshot)
  expect(await screen.findByRole('button', { name: 'score.png ×' })).toBeVisible()
  const put = vi.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === 'PUT').at(-1)!
  expect(put[1]).toMatchObject({ rawBody: screenshot, contentType: 'image/png' })
  await user.type(screen.getByLabelText('Motif obligatoire'), 'Score inversé')
  await user.click(button('Contester ces résultats'))
  expect(lastMutation().body).toMatchObject({
    action: { kind: 'dispute', submission_id: 'report', reason: 'Score inversé', evidence: [put[0].split('/').pop()] },
  })
})

it('lets the organizer decide a dispute against a selected report and keeps its history visible', async () => {
  view.participant_id = null
  view.can_manage = true
  view.workflow.disputes = [{ id: 'claim', actor_id: alice, submission_id: 'report', reason: 'Score contesté',
    evidence: [], created_at: '', decision: null }]
  view.identities = { [alice]: 'Alice' }
  view.workflow.history = [{ id: 'decision', actor_id: alice, created_at: '2027-01-02T18:00:00Z',
    action: 'match.corrected', reason: 'Résultat précédent', after: null,
    before: { participants: [{ participant_id: alice, rank: 2, games_won: 1, stats: {} }, null] } }]
  const user = userEvent.setup()
  draw()
  await user.click(await screen.findByRole('button', { name: 'Litiges' }))
  expect(await screen.findByText('Score contesté')).toBeVisible()
  expect(button('Enregistrer la décision')).toBeDisabled()
  await user.selectOptions(screen.getByLabelText('Résultats à retenir'), 'report')
  await user.selectOptions(screen.getByLabelText('Décision de l’organisation'), 'rejectClaim')
  await user.type(screen.getByLabelText('Motif obligatoire'), 'Feuille vérifiée')
  await user.click(button('Enregistrer la décision'))
  expect(lastMutation().body).toMatchObject({
    action: { kind: 'resolve', dispute_id: 'claim', submission_id: 'report', accepted: false, reason: 'Feuille vérifiée' },
  })
  await user.click(await screen.findByRole('button', { name: 'Historique' }))
  expect(await screen.findByText('Résultat précédent')).toBeVisible()
  expect(screen.getByText('Alice · 2 · 1 Parties gagnées')).toBeVisible()
})

it('previews a finished match correction and requires acknowledgement before resetting its downstream match', async () => {
  view.can_manage = true
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path.endsWith('/workflow')) return view
    if (path.endsWith('/stats')) return []
    if (path.endsWith('/correction-preview')) return {
      revision: 'v8', requires_resolution: true, affected: [
        { match_id: 'final', step_position: 2, round: 1, number: 1, group_index: null, archived: false },
      ],
    }
    return {}
  })
  const user = userEvent.setup()
  draw({ match: { ...match, status: 'finished' } })
  await user.click(await screen.findByRole('button', { name: 'Corriger les résultats définitifs' }))
  await user.type(screen.getByLabelText('Motif obligatoire'), 'Relecture de la feuille')
  const ranks = await screen.findAllByRole('spinbutton', { name: 'Classement' })
  await user.type(ranks[0], '1')
  await user.type(ranks[1], '2')
  await user.click(button('Vérifier les conséquences'))
  expect(await screen.findByText(/Étape 2 · Tour 1 · Match 1/)).toBeVisible()
  expect(button('Appliquer la correction')).toBeDisabled()
  await user.click(screen.getByLabelText('J’accepte de rejouer les matchs affectés'))
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'))
  await user.click(button('Appliquer la correction'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Votre saisie est conservée')
  const first = lastMutation()
  await user.click(button('Appliquer la correction'))
  expect(lastMutation()).toEqual(first)
  expect(first).toMatchObject({ path: expect.stringMatching(/\/corrections$/), body: {
    operation_id: expect.any(String), revision: 'v8', reset_downstream: true, reason: 'Relecture de la feuille',
    report: { games: [{ attributes: {}, results: [{ participant_id: alice, rank: 1, stats: {} }, { participant_id: bob, rank: 2, stats: {} }] }] },
  } })
})
