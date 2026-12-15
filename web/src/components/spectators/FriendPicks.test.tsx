import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { I18nProvider } from '@/i18n/I18nProvider'
import { AuthProvider } from '@/lib/auth/AuthProvider'
import { BOB, jsonResponse, ME, routeFetch, signInAs, TOURNAMENT_ID } from '@/test/render'
import { FriendPicks } from './FriendPicks'

const MATCH = 'abababab-abab-4bab-8bab-000000000001'
const GROUPS = [
  { id: '7a7a7a7a-7a7a-47a7-8a7a-7a7a7a7a7a7a', name: 'Les potes', owner_id: ME.id, members: [], created_at: '', updated_at: '' },
  { id: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', name: 'Bureau', owner_id: BOB.id, members: [], created_at: '', updated_at: '' },
]
const NAMES: Record<string, string> = { p1: 'Karmine', p2: 'Vitality', p3: 'Fnatic' }

function renderPicks() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <AuthProvider>
          <FriendPicks tournamentId={TOURNAMENT_ID} subject={{ kind: 'match', id: MATCH, nameOf: (id) => NAMES[id] ?? id }} />
        </AuthProvider>
      </MemoryRouter>
    </I18nProvider>,
  )
}

const prediction = (user: { id: string; username: string }, overrides: Record<string, unknown>) => ({
  id: `pred-${user.id}`,
  user_id: user.id,
  username: user.username,
  tournament_id: TOURNAMENT_ID,
  match_id: MATCH,
  winner_id: null,
  ranking: null,
  score: null,
  outcome: 'pending',
  points: 0,
  created_at: '',
  updated_at: '',
  ...overrides,
})

beforeEach(() => signInAs('user'))

it('match : charge mes groupes, puis compare les pronostics du groupe choisi', async () => {
  const fetchMock = routeFetch((path) => {
    if (path === '/groups') return jsonResponse(200, GROUPS)
    if (path.startsWith(`/groups/${GROUPS[0].id}/`)) {
      return jsonResponse(200, {
        locked: true,
        predictions: [
          prediction(BOB, { winner_id: 'p1', score: { winner_games: 2, loser_games: 1 }, outcome: 'correct', points: 15 }),
          prediction(ME, { ranking: ['p2', 'p3'] }),
        ],
      })
    }
    if (path.startsWith(`/groups/${GROUPS[1].id}/`)) return jsonResponse(404, { error: 'not_found' })
    return jsonResponse(404, { error: 'not_found' })
  })
  const user = userEvent.setup()
  renderPicks()
  expect(fetchMock).not.toHaveBeenCalled()
  await user.click(screen.getByText('Choix de mes groupes'))
  const list = await screen.findByRole('list', { name: 'Choix de mes groupes' })
  const [bob, me] = within(list).getAllByRole('listitem')
  expect(bob).toHaveTextContent('Karmine · 2–1')
  expect(bob).toHaveTextContent('Juste · 15 pts')
  expect(me).toHaveTextContent('Vitality › Fnatic')
  expect(me).toHaveTextContent('alice (vous)')

  // Groupe quitté entre-temps : ses données ne sont plus montrées, sans réessai.
  await user.selectOptions(screen.getByLabelText('Groupe'), GROUPS[1].id)
  expect(await screen.findByText('Ce groupe est introuvable ou vous n’en faites plus partie.')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Choix de mes groupes' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument()
})

it('sans groupe : propose d’en rejoindre un', async () => {
  routeFetch(() => jsonResponse(200, []))
  const user = userEvent.setup()
  renderPicks()
  await user.click(screen.getByText('Choix de mes groupes'))
  expect(await screen.findByRole('link', { name: 'Mes groupes' })).toHaveAttribute('href', '/groups')
})

it('erreur de lecture des groupes : réessayable', async () => {
  let fail = true
  routeFetch((path) => {
    if (path === '/groups') return fail ? jsonResponse(500) : jsonResponse(200, [GROUPS[0]])
    return jsonResponse(200, { locked: true, predictions: [] })
  })
  const user = userEvent.setup()
  renderPicks()
  await user.click(screen.getByText('Choix de mes groupes'))
  const retry = await screen.findByRole('button', { name: 'Réessayer' })
  fail = false
  await user.click(retry)
  expect(await screen.findByText('Groupe Les potes')).toBeInTheDocument()
  expect(await screen.findByText('Aucun membre du groupe n’a fait de choix.')).toBeInTheDocument()
})
