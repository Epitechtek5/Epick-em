import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { makeMatch, participant } from '@/test/matches'
import { BOB, ME, STAT_A, STAT_B, TT_MINE, jsonResponse, routeFetch, signInAs, userResponse } from '@/test/render'
import { MatchReportEditor } from './MatchReportEditor'

it('preserves scores across games and submits validated team totals, player stats and MVP', async () => {
  signInAs()
  const match = makeMatch({
    best_of: 3,
    participants: [participant('match', 'team'), participant('match', BOB.id)],
  })
  routeFetch((path) => {
    if (path === `/games/${match.game_id}/stats`) return jsonResponse(200, [
      STAT_A, STAT_B,
      { id: 'mvp', key: 'mvp', type: 'mvp', name: 'MVP' },
      { id: 'map', key: 'map', type: 'select', scope: 'match', name: 'Carte', options: [{ key: 'a', label: 'Arena' }] },
    ])
    if (path === `/tournament-teams/${TT_MINE.id}/members`) return jsonResponse(200, [{ user_id: ME.id }])
    return userResponse(path) ?? jsonResponse(404)
  })
  const submit = vi.fn()
  const user = userEvent.setup()
  render(<MatchReportEditor match={match} busy={false} label="Envoyer"
    identity={(id) => id === 'team' ? { name: TT_MINE.name, teamId: TT_MINE.id } : { name: BOB.username }}
    onSubmit={submit} />)

  const team = within(await screen.findByRole('group', { name: TT_MINE.name }))
  const solo = within(screen.getByRole('group', { name: BOB.username }))
  const send = () => user.click(screen.getByRole('button', { name: 'Envoyer' }))
  await send()
  expect(await screen.findByRole('alert')).toHaveTextContent('Vérifiez les scores')
  expect(submit).not.toHaveBeenCalled()

  await user.selectOptions(screen.getByLabelText('Carte'), 'a')
  await user.selectOptions(screen.getByLabelText('MVP'), await screen.findByRole('option', { name: ME.username }))
  await user.type(team.getByLabelText('Classement'), '1')
  await user.type(solo.getByLabelText('Classement'), '2')
  await user.type(team.getAllByRole('textbox', { name: STAT_A.name })[0], '12')
  await user.click(team.getByText(ME.username))
  const playerKills = team.getAllByRole('textbox', { name: STAT_A.name })[1]
  await user.type(playerKills, '9')
  const accuracy = solo.getByLabelText(STAT_B.name)
  await user.type(accuracy, '101')
  await send()
  expect(screen.getByRole('alert')).toBeVisible()
  expect(submit).not.toHaveBeenCalled()
  await user.clear(accuracy)
  await user.type(accuracy, '87,5')

  await user.click(screen.getByRole('button', { name: 'Ajouter une partie' }))
  expect(team.getByLabelText('Classement')).toHaveValue(null)
  await user.click(screen.getByRole('button', { name: 'Partie 1' }))
  expect(team.getByLabelText('Classement')).toHaveValue(1)
  await user.click(screen.getByRole('button', { name: 'Retirer la dernière partie' }))
  expect(screen.queryByRole('button', { name: 'Partie 2' })).not.toBeInTheDocument()
  await send()
  expect(submit).toHaveBeenCalledWith({ games: [{
    attributes: { map: 'a', mvp: ME.id },
    results: [
      { participant_id: 'team', rank: 1, stats: { total: { kills: 12 }, players: { [ME.id]: { kills: 9 } } } },
      { participant_id: BOB.id, rank: 2, stats: { accuracy: 87.5 } },
    ],
  }] })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
