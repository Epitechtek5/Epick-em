import { fireEvent, screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { id, session, tournament } from './tournament';
import { useAuth } from '../../src/features/auth/session';
import { getGame } from '../../src/features/games/api';
import * as api from '../../src/features/tournaments/api';
import { getUser, listUsers } from '../../src/features/users/api';
import i18n from '../../src/i18n';

jest.mock('../../src/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('../../src/features/tournaments/api');
jest.mock('../../src/features/users/api');
jest.mock('../../src/features/games/api');
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(effect, [effect]),
  useLocalSearchParams: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
export const candidate = {
  id: 'candidate',
  username: 'Morgan',
  role: 'user' as const,
};
const game = {
  id: tournament.game_id,
  name: 'Chess',
  images: [],
  description: '',
};

export async function setupTournamentScreen() {
  jest.mocked(useLocalSearchParams).mockReturnValue({ tournamentId: id });
  await i18n.changeLanguage('en');
  session.refreshUser.mockResolvedValue(undefined);
  jest
    .mocked(useAuth)
    .mockReturnValue({ ...session, user: { ...session.user, role: 'admin' } });
  jest.mocked(api.getTournament).mockResolvedValue(tournament);
  jest.mocked(api.getTournamentAccess).mockImplementation(async () => {
    const admin = useAuth().user?.role === 'admin';
    return {
      role: null,
      global_admin: admin,
      can_manage: admin,
      can_referee: admin,
      can_assign_roles: admin,
      can_duplicate: admin,
    };
  });
  jest
    .mocked(api.listTournamentRoles)
    .mockResolvedValue({ owner_id: id, roles: [] });
  jest.mocked(api.listTournamentTemplates).mockResolvedValue([]);
  jest.mocked(api.listTournamentInvitations).mockResolvedValue([]);
  jest.mocked(listUsers).mockResolvedValue([session.user, candidate]);
  jest.mocked(getUser).mockResolvedValue(session.user);
  jest.mocked(getGame).mockResolvedValue(game);
}

export function enter(label: string, value: string) {
  return fireEvent.changeText(screen.getByLabelText(label), value);
}
export async function press(label: string) {
  await fireEvent.press(await screen.findByText(label));
}
