import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { MatchActivityPanel } from '@/components/matches/MatchActivityPanel';
import { useGameResource } from '@/features/games/use-game-resource';
import type { MatchStatus } from '@/features/matches/types';
import { matchApi } from '@/features/matches/api';
import i18n from '@/i18n';
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/features/games/use-game-resource', () => ({
  useGameResource: jest.fn(),
}));
jest.mock('@/features/matches/api', () => ({ matchApi: jest.fn() }));
const params = {
  tournamentId: '11111111-1111-4111-8111-111111111111',
  stepId: '22222222-2222-4222-8222-222222222222',
  matchId: '33333333-3333-4333-8333-333333333333',
};
it.each([
  ['ongoing', true, true, true, false, 'matchWorkflow.disputes', 'disputes'],
  ['scheduled', false, true, false, true, 'matchWorkflow.reports', 'reports'],
  ['ongoing', false, true, false, false, 'matchWorkflow.submit', 'submit'],
  [
    'ongoing',
    true,
    false,
    false,
    false,
    'matchWorkflow.adjudicate',
    'adjudicate',
  ],
  [
    'finished',
    true,
    false,
    false,
    false,
    'matchWorkflow.correct',
    'adjudicate',
  ],
  ['finished', false, false, false, false, 'matchWorkflow.history', 'history'],
  [
    'cancelled',
    false,
    false,
    false,
    false,
    'matchWorkflow.schedule',
    'schedule',
  ],
] as const)(
  'offers %s participants and referees their permitted action',
  async (status, canManage, member, dispute, pending, key, section) => {
    await i18n.changeLanguage('en');
    const workflow = jest.fn().mockResolvedValue({});
    jest.mocked(matchApi).mockReturnValue({
      ...jest
        .requireActual('@/features/matches/api')
        .matchApi('token', params.tournamentId, params.stepId),
      workflow,
    });
    jest.mocked(useGameResource).mockReturnValue({
      data: {
        can_manage: canManage,
        participant_id: member ? 'p' : null,
        workflow: {
          submissions: pending
            ? [{ status: 'pending', confirmations: {} }]
            : [],
          disputes: dispute ? [{ decision: null }] : [],
        },
      },
      loading: false,
      refreshing: false,
      error: '',
      reload: jest.fn(),
      setData: jest.fn(),
    });
    await render(
      <MatchActivityPanel {...params} status={status as MatchStatus} />,
    );
    await jest.mocked(useGameResource).mock.calls[0][0]('token');
    expect(workflow).toHaveBeenCalledWith(params.matchId);
    await fireEvent.press(screen.getByText(i18n.t(key)));
    expect(router.push).toHaveBeenCalledWith({
      pathname: expect.stringMatching(/workflow$/),
      params: { ...params, section },
    });
    if (!member && !canManage)
      expect(screen.queryByText(i18n.t('matchWorkflow.submit'))).toBeNull();
  },
);
it('lets the user retry a failed workflow lookup', async () => {
  const reload = jest.fn();
  jest.mocked(useGameResource).mockReturnValue({
    data: null,
    loading: false,
    refreshing: false,
    error: 'errors.network',
    reload,
    setData: jest.fn(),
  });
  await render(<MatchActivityPanel {...params} status="ongoing" />);
  await fireEvent.press(screen.getByText('Retry'));
  expect(reload).toHaveBeenCalledWith(true);
});

it('allows cached history while the parent match blocks the submission workflow', async () => {
  const prop = { ...params, status: 'ongoing' as const };
  jest.mocked(useGameResource).mockReturnValue({
    data: {
      can_manage: false,
      participant_id: 'p',
      workflow: { submissions: [], disputes: [] },
    },
    error: '',
    loading: false,
    refreshing: false,
    reload: jest.fn(),
    setData: jest.fn(),
  });
  const view = await render(<MatchActivityPanel {...prop} readOnly />);
  const action = { name: i18n.t('matchWorkflow.submit') };
  expect(screen.getByRole('button', action)).toBeDisabled();
  await fireEvent.press(screen.getByText(i18n.t('matchWorkflow.history')));
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({ params: { ...params, section: 'history' } }),
  );
  await view.rerender(<MatchActivityPanel {...prop} />);
  expect(screen.getByRole('button', action)).toBeEnabled();
});
