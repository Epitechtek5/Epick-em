import * as pictures from '../src/features/pictures/api';
import {
  candidate,
  enter,
  press,
  setupTournamentScreen,
} from './fixtures/tournament-screen';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../src/features/auth/session';
import * as api from '../src/features/tournaments/api';
import { getUser } from '../src/features/users/api';
import i18n from '../src/i18n';
import {
  CreateTournamentScreen,
  EditTournamentScreen,
} from '../src/screens/tournaments/TournamentEditorScreen';
import TournamentManagementScreen from '../src/screens/tournaments/TournamentManagementScreen';
import { id, session, tournament } from './fixtures/tournament';

// Native OS pickers have their own tests. Supply the selected value at their UI boundary.
jest.mock('../src/components/tournaments/date-field', () => ({
  TournamentDateField: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string | null;
    onChange: (value: string) => void;
  }) => {
    const { TextInput } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return (
      <TextInput
        accessibilityLabel={label}
        value={value ?? ''}
        onChangeText={onChange}
      />
    );
  },
}));
jest.mock('../src/components/teams/game-filter-select', () => ({
  GameFilterSelect: ({
    onSelect,
  }: {
    onSelect: (game: { id: string; name: string }) => void;
  }) => {
    const { Button } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return (
      <Button
        title="Choose chess"
        onPress={() => onSelect({ id: 'chess', name: 'Chess' })}
      />
    );
  },
}));

beforeEach(setupTournamentScreen);

it('creates an invitation-only team tournament with a required registration question', async () => {
  jest.mocked(api.createTournament).mockResolvedValue(tournament);
  await render(<CreateTournamentScreen />);
  await press('Continue');
  expect(await screen.findByText('Select a game.')).toBeTruthy();
  expect(api.createTournament).not.toHaveBeenCalled();
  await press('Choose chess');
  await enter('Name', '  Winter open ');
  await press('Description and rules');
  await press('Mode and visibility');
  await enter('Description', ' A team event ');
  await press('Hybrid');
  await enter('Location', ' Paris ');
  await press('Invitation only');
  await enter('Rules', ' Fair play ');
  await press('Continue');
  await enter('Start date', '2027-01-02T10:00:00Z');
  await enter('End date', '2027-01-03T11:00:00Z');
  await press('Advanced scheduling');
  await enter('Registration opens', '2026-12-01T10:00:00Z');
  await enter('Registration closes', '2026-12-31T10:00:00Z');
  await enter('Check-in opens', '2027-01-02T08:00:00Z');
  await enter('Check-in closes', '2027-01-02T09:00:00Z');
  await press('Continue');
  await press('Team');
  await press('Capacity');
  await press(i18n.t('tournaments.status.registration'));
  await press('Custom form');
  await enter('Minimum starters', '2');
  await enter('Maximum starters', '4');
  await enter('Maximum substitutes', '1');
  await enter('Maximum participants', '16');
  await press('Administrator approval');
  await press('Enabled');
  await press('Add registration field');
  await press('Delete');
  await press('Add registration field');
  await enter('Field key', 'division!');
  await enter('Field label', 'Division');
  await press('Choice');
  await enter('Options (comma-separated)', 'Gold, Silver, ');
  await press('Yes');
  await press('Create tournament');
  expect(api.createTournament).toHaveBeenCalledWith('token', {
    name: 'Winter open',
    description: 'A team event',
    game_id: 'chess',
    mode: 'hybrid',
    location: 'Paris',
    visibility: 'invitation_only',
    rules: 'Fair play',
    start_date: '2027-01-02T10:00:00.000Z',
    end_date: '2027-01-03T11:00:00.000Z',
    registration_open_at: '2026-12-01T10:00:00.000Z',
    registration_close_at: '2026-12-31T10:00:00.000Z',
    check_in_open_at: '2027-01-02T08:00:00.000Z',
    check_in_close_at: '2027-01-02T09:00:00.000Z',
    participant_type: 'team',
    team_min_starters: 2,
    team_max_starters: 4,
    team_max_substitutes: 1,
    max_participants: 16,
    registration_policy: 'approval_required',
    waiting_list_enabled: true,
    registration_fields: [
      {
        key: 'division',
        label: 'Division',
        field_type: 'select',
        required: true,
        options: ['Gold', 'Silver'],
      },
    ],
    team_scoring_mode: 'none',
    team_scoring_n: null,
  });
  expect(router.replace).toHaveBeenCalledWith(
    expect.objectContaining({ params: { tournamentId: id } }),
  );
});

it('lets the owner retry a failed edit and sends only the scoring changes', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest
    .mocked(api.updateTournament)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(tournament);
  await render(<EditTournamentScreen />);
  expect(await screen.findByText('Game: Chess')).toBeTruthy();
  await press('Participants');
  await press(i18n.t('tournaments.editor.scoring'));
  await press('Save changes');
  expect(await screen.findByText('No changes to save.')).toBeTruthy();
  await press('Top N players');
  await enter('Scored team members', '3');
  await press('Save changes');
  expect(await screen.findByText(i18n.t('errors.network'))).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();
  await press('Save changes');
  expect(api.updateTournament).toHaveBeenLastCalledWith('token', id, {
    team_scoring_mode: 'top_n',
    team_scoring_n: 3,
  });
  expect(router.replace).toHaveBeenCalledWith(
    expect.objectContaining({ params: { tournamentId: id } }),
  );
});

it('lets a regular user create a draft', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest.mocked(api.createTournament).mockResolvedValue(tournament);
  await render(<CreateTournamentScreen />);
  await press('Choose chess');
  await enter('Name', 'My first tournament');
  await press('Continue');
  await enter('Start date', '2027-01-02T10:00:00Z');
  await enter('End date', '2027-01-03T11:00:00Z');
  await press('Continue');
  await press('Tournament');
  expect(screen.getByLabelText('Name').props.value).toBe('My first tournament');
  await press('Participants');
  await press('Create tournament');
  expect(api.createTournament).toHaveBeenCalledWith(
    'token',
    expect.objectContaining({ name: 'My first tournament' }),
  );
});
it('retries a failed picture upload without creating another tournament', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  const draft = {
    ...tournament,
    name: 'New cup',
    start_date: '2027-01-02T10:00:00Z',
  };
  jest
    .mocked(api.createTournament)
    .mockImplementation(async (_, input) => ({ ...draft, ...input }));
  const gallery = jest
    .spyOn(pictures, 'listPictures')
    .mockResolvedValue([{ id: '2', data_url: 'data:image/png;base64,abc' }]);
  const upload = jest
    .spyOn(pictures, 'savePicture')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(undefined);
  try {
    await render(<CreateTournamentScreen />);
    await press('Choose chess');
    await enter('Name', 'New cup');
    await press(i18n.t('pictures.gallery'));
    await fireEvent.press(
      await screen.findByLabelText(i18n.t('pictures.preset', { id: '2' })),
    );
    await press('Continue');
    await enter('Start date', '2027-01-02T10:00:00Z');
    await enter('End date', '2027-01-03T11:00:00Z');
    await press('Continue');
    await press('Create tournament');
    expect(await screen.findByText(i18n.t('pictures.saveFailed'))).toBeTruthy();
    await press('Save changes');
    expect(api.createTournament).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenLastCalledWith(
      'token',
      'tournaments',
      id,
      expect.objectContaining({ preset: '2' }),
    );
  } finally {
    gallery.mockRestore();
    upload.mockRestore();
  }
});
it('keeps observers out of tournament creation', async () => {
  jest.mocked(useAuth).mockReturnValue({
    ...session,
    user: { ...session.user, role: 'watcher' },
  });
  await render(<CreateTournamentScreen />);
  expect(screen.getByText(i18n.t('errors.forbidden'))).toBeTruthy();
});
it('denies editing another owner’s tournament', async () => {
  jest.mocked(useAuth).mockReturnValue(session);
  jest
    .mocked(api.listTournamentRoles)
    .mockResolvedValue({ owner_id: candidate.id, roles: [] });
  await render(<EditTournamentScreen />);
  expect(await screen.findByText(i18n.t('errors.forbidden'))).toBeTruthy();
  expect(screen.queryByText('Save changes')).toBeNull();
});

it('filters role candidates and confirms an ownership transfer before submitting it', async () => {
  jest
    .mocked(api.getTournament)
    .mockResolvedValue({ ...tournament, visibility: 'invitation_only' });
  jest.mocked(api.listTournamentRoles).mockResolvedValue({
    owner_id: id,
    roles: [
      { user_id: 'referee', role: 'referee', granted_by: id, granted_at: '' },
    ],
  });
  jest
    .mocked(api.listTournamentInvitations)
    .mockResolvedValue([
      { user_id: 'invited', invited_by: id, invited_at: '' },
    ]);
  jest.mocked(getUser).mockImplementation(async (_token, userId) => {
    if (userId === 'referee') throw new Error('Removed account');
    return userId === id
      ? session.user
      : { ...candidate, username: 'Invited player' };
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<TournamentManagementScreen />);
    expect(await screen.findByText('Owner: alice')).toBeTruthy();
    await enter('Search usernames', 'MOR');
    await fireEvent.press(screen.getByLabelText(/^User:/));
    await press('Morgan');
    await press('Administrator');
    await press('Assign role');
    expect(api.assignTournamentRole).toHaveBeenCalledWith(
      'token',
      id,
      candidate.id,
      'admin',
    );
    await press('Invite user');
    expect(api.inviteToTournament).toHaveBeenCalledWith(
      'token',
      id,
      candidate.id,
    );
    await fireEvent.press(screen.getAllByText('Delete')[0]);
    expect(api.revokeTournamentRole).toHaveBeenCalledWith(
      'token',
      id,
      'referee',
    );
    await fireEvent.press(screen.getAllByText('Delete')[1]);
    expect(api.uninviteFromTournament).toHaveBeenCalledWith(
      'token',
      id,
      'invited',
    );
    await press('Transfer ownership');
    expect(api.transferTournamentOwnership).not.toHaveBeenCalled();
    const confirm = alert.mock.lastCall?.[2]?.find(
      (button) => button.text === 'Confirm',
    );
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm!.onPress!();
    });
    expect(api.transferTournamentOwnership).toHaveBeenCalledWith(
      'token',
      id,
      candidate.id,
    );
  } finally {
    alert.mockRestore();
  }
});

it('saves and reuses a template and navigates to the resulting copy', async () => {
  jest
    .mocked(api.listTournamentTemplates)
    .mockResolvedValue([{ ...tournament, id: 'template', name: 'Regional' }]);
  jest
    .mocked(api.duplicateTournament)
    .mockResolvedValue({ ...tournament, id: 'duplicate' });
  jest
    .mocked(api.createTournamentFromTemplate)
    .mockResolvedValue({ ...tournament, id: 'from-template' });
  jest
    .mocked(api.saveTournamentTemplate)
    .mockRejectedValueOnce(new Error('offline'));
  await render(<TournamentManagementScreen />);
  await screen.findByText('Duplicate or reuse');
  await enter('Name', ' New open ');
  await press('Save as template');
  expect(await screen.findByText(i18n.t('errors.network'))).toBeTruthy();
  await press('Save as template');
  expect(api.saveTournamentTemplate).toHaveBeenLastCalledWith('token', id, {
    name: 'New open',
  });
  await press('Duplicate tournament');
  expect(api.duplicateTournament).toHaveBeenCalledWith('token', id, {
    name: 'New open',
  });
  expect(router.push).toHaveBeenCalledWith(
    expect.objectContaining({ params: { tournamentId: 'duplicate' } }),
  );
  await press('Create from Regional');
  expect(api.createTournamentFromTemplate).toHaveBeenCalledWith(
    'token',
    'template',
    { name: 'New open' },
  );
  expect(router.push).toHaveBeenLastCalledWith(
    expect.objectContaining({ params: { tournamentId: 'from-template' } }),
  );
});
