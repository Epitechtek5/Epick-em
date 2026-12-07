import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { TourProvider, TourLanding, TourExample } from '@/features/guide/Tour';
import HelpScreen from '@/app/help';
import IndexScreen from '@/app/index';
import { SessionRecovery } from '@/components/session-recovery';
import DemoScreen from '@/app/tour-example';
import { readProgress, saveProgress } from '@/features/guide/progress';
import { useAuth } from '@/features/auth/session';
import { useInvitationReturn } from '@/features/invitations/navigation';
import i18n from '@/i18n';
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-router', () => ({
  router: {
    navigate: jest.fn(),
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    canGoBack: jest.fn(),
  },
  useFocusEffect: (focus: () => void) =>
    jest.requireActual('react').useEffect(focus, [focus]),
  usePathname: () => '/home',
  useLocalSearchParams: jest.fn(() => ({})),
}));
jest.mock('@/features/guide/progress');
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/invitations/navigation', () => ({
  useInvitationReturn: jest.fn(),
}));
const read = jest.mocked(readProgress),
  save = jest.mocked(saveProgress);
function auth(id: string | null) {
  jest.mocked(useAuth).mockReturnValue({
    user: id ? { id, username: id, role: 'user' } : null,
    token: id ? 'access' : null,
  } as ReturnType<typeof useAuth>);
}
beforeEach(async () => {
  auth('alice');
  await i18n.changeLanguage('en');
  jest
    .mocked(useInvitationReturn)
    .mockReturnValue({ target: null, remember: jest.fn(), clear: jest.fn() });
  save.mockResolvedValue(0);
});
function Visit({ children }: PropsWithChildren) {
  return (
    <TourProvider>
      <TourLanding />
      {children}
    </TourProvider>
  );
}
it('guides a new account through the agenda, handles an empty fixture and saves completion', async () => {
  read.mockResolvedValue(0);
  await render(
    <Visit>
      <TourExample>
        <Text>No fixtures</Text>
      </TourExample>
    </Visit>,
  );
  expect(await screen.findByText('Open Matches')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Next'));
  expect(router.navigate).toHaveBeenCalledWith(
    '/(authenticated)/(tabs)/matches',
  );
  expect(
    screen.getByText(/Example · Lynx/, { includeHiddenElements: true }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByText('Previous'));
  expect(router.navigate).toHaveBeenCalledWith('/(authenticated)/(tabs)/home');
  await fireEvent.press(screen.getByText('Next'));
  await fireEvent.press(screen.getByText('Next'));
  await fireEvent.press(screen.getByText('Finish'));
  await waitFor(() => expect(save).toHaveBeenCalledWith('alice', 'access', 4));
  expect(screen.queryByText('Find help')).toBeNull();
});
it('offers resume for an interrupted tour and persists a skip', async () => {
  read.mockResolvedValue(2);
  await render(<Visit />);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Resume the tour' }),
  );
  expect(router.navigate).toHaveBeenCalledWith(
    '/(authenticated)/(tabs)/matches',
  );
  await fireEvent.press(screen.getByText('Skip'));
  expect(save).toHaveBeenCalledWith('alice', 'access', 5);
});
it('gives pending invitations priority and never starts automatically while signed out', async () => {
  jest.mocked(useInvitationReturn).mockReturnValue({
    target: '/invitations',
    remember: jest.fn(),
    clear: jest.fn(),
  } as ReturnType<typeof useInvitationReturn>);
  const view = await render(<Visit />);
  expect(read).not.toHaveBeenCalled();
  auth(null);
  await view.rerender(<Visit />);
  expect(read).not.toHaveBeenCalled();
});
it('lets existing accounts replay the tour without overwriting their saved choice', async () => {
  read.mockResolvedValue(4);
  await render(
    <Visit>
      <HelpScreen />
    </Visit>,
  );
  await fireEvent.press(screen.getByText('Replay the tour'));
  await fireEvent.press(screen.getByText('Skip'));
  expect(save).not.toHaveBeenCalled();
});
it.each([
  ['fr', 'contester', 'Contester un résultat'],
  ['en', 'dispute', 'Dispute a result'],
  ['es', 'impugnar', 'Impugnar un resultado'],
])(
  'searches and expands embedded help in %s without authentication',
  async (lang, term, title) => {
    auth(null);
    await i18n.changeLanguage(lang);
    await render(<HelpScreen />);
    expect(screen.queryByText('Replay the tour')).toBeNull();
    const input = screen.getByDisplayValue('');
    await fireEvent.changeText(input, term);
    const article = screen.getByRole('button', { name: title });
    await fireEvent.press(article);
    expect(
      screen.getByRole('button', { name: title, expanded: true }),
    ).toBeOnTheScreen();
    await fireEvent.press(article);
    await fireEvent.changeText(input, 'xxxqqq');
    expect(screen.queryByText(title)).toBeNull();
  },
);
it('opens a contextual article directly and handles back from a standalone help link', async () => {
  jest.mocked(useLocalSearchParams).mockReturnValueOnce({ article: 'report' });
  jest.mocked(router.canGoBack).mockReturnValueOnce(false);
  await render(<HelpScreen />);
  expect(
    screen.getByRole('button', {
      name: 'Report and confirm a result',
      expanded: true,
    }),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Back'));
  expect(router.replace).toHaveBeenCalledWith('/');
});
it('offers a retry and public offline help while a stored identity is unverified', async () => {
  const retryRestore = jest.fn().mockResolvedValue(undefined);
  jest.mocked(useAuth).mockReturnValue({
    user: null,
    initializing: false,
    restoreError: true,
    retryRestore,
  } as unknown as ReturnType<typeof useAuth>);
  const view = await render(<IndexScreen />);
  expect(screen.getByText('Connection unavailable')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Retry'));
  expect(retryRestore).toHaveBeenCalledTimes(1);
  await view.rerender(<SessionRecovery />);
  await fireEvent.press(screen.getByText('Help centre'));
  expect(router.push).toHaveBeenCalledWith('/help');
});
it('reaches and leaves the example without contacting the API', async () => {
  await render(<DemoScreen />);
  await fireEvent.press(screen.getByLabelText('Help centre'));
  expect(router.push).toHaveBeenCalledWith('/help');
  await fireEvent.press(screen.getByText('Back'));
  expect(router.back).toHaveBeenCalled();
});
