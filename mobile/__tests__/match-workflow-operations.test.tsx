import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { useAuth } from '@/features/auth/session';
import { useMatchContext } from '@/features/matches/context';
import type { WorkflowView } from '@/features/matches/workflow-types';
import MatchWorkflowScreen from '@/screens/matches/MatchWorkflowScreen';
import i18n from '@/i18n';
import {
  alice,
  bob,
  context,
  match,
  tournamentId,
  stepId,
  matchId,
  config,
} from './fixtures/match-games';
import { session } from './fixtures/tournament';

jest.mock('expo-router', () => ({
  useFocusEffect: (focus: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(focus, [focus]),
}));
jest.mock('@/features/auth/session', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/matches/context', () => ({
  ...jest.requireActual('@/features/matches/context'),
  useMatchContext: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'evidence-id' }));
const mockDelete = jest.fn();
const mockWrite = jest.fn();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  File: class {
    uri: string;
    exists = true;
    size = 4;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    bytes() {
      return Promise.resolve(new Uint8Array([0, 1, 2, 3]));
    }
    write = mockWrite;
    delete = mockDelete;
  },
}));

const root =
  '/tournaments/' + tournamentId + '/steps/' + stepId + '/matches/' + matchId;
let view: WorkflowView;
let rejectNext = false;
const reload = jest.fn().mockResolvedValue(undefined);
function setMatch(status: typeof match.status) {
  jest.mocked(useMatchContext).mockReturnValue({
    data: { ...context, match: { ...match, status } },
    error: '',
    loading: false,
    refreshing: false,
    reload,
    setData: jest.fn(),
    tournamentId,
    stepId,
    matchId,
  });
}
const t = (key: string) => i18n.t('matchWorkflow.' + key);
const press = (key: string) => fireEvent.press(screen.getByText(t(key)));
const fill = (key: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(t(key)), value);
const posts = (suffix: string) =>
  jest
    .mocked(fetch)
    .mock.calls.filter(
      ([url, opts]) =>
        String(url).endsWith('/' + suffix) && opts?.method === 'POST',
    )
    .map(([, opts]) => JSON.parse(String(opts?.body)));
async function open() {
  await render(<MatchWorkflowScreen />);
  await screen.findByText(t('independent'));
}

beforeEach(async () => {
  jest.clearAllMocks();
  rejectNext = false;
  await i18n.changeLanguage('en');
  setMatch('ongoing');
  jest.mocked(useAuth).mockReturnValue({
    ...session,
    refreshUser: jest.fn().mockResolvedValue(undefined),
  });
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  view = {
    participant_id: bob,
    can_manage: true,
    identities: { [bob]: 'Bob' },
    workflow: {
      revision: 2,
      schedule: {
        scheduled_at: null,
        duration_minutes: null,
        venue: null,
        station: null,
        called_at: null,
        delay_minutes: 0,
      },
      attendance: {},
      submissions: [
        {
          id: 'reported',
          actor_id: alice,
          participant_id: alice,
          status: 'pending',
          results: [],
          games: [
            {
              attributes: { map: 'ascent' },
              results: [{ participant_id: bob, rank: 2, stats: { kills: 3 } }],
            },
          ],
          confirmations: {},
          created_at: '',
        },
      ],
      disputes: [],
      history: [],
    },
  };
  globalThis.fetch = jest.fn(
    async (url: RequestInfo | URL, opts?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const ok = (value: unknown) =>
        ({ ok: true, status: 200, json: async () => value }) as Response;
      if (path === root + '/workflow') {
        if (rejectNext && opts?.method === 'POST') {
          rejectNext = false;
          return { ok: false, status: 409, json: async () => ({}) } as Response;
        }
        return ok(view);
      }
      if (path.endsWith('/stats')) return ok(config.stats);
      if (path.endsWith('/scoring-rules')) return ok([]);
      if (path === root + '/correction-preview')
        return ok({
          revision: 'verified',
          requires_resolution: true,
          affected: [
            {
              match_id: 'next',
              step_position: 3,
              number: 2,
              round: 1,
              status: 'scheduled',
              archived: true,
            },
          ],
        });
      if (path === root + '/corrections') return ok(view.workflow);
      if (path === root + '/evidence/evidence-id')
        return opts?.method === 'PUT'
          ? ok({})
          : ({
              ok: true,
              status: 200,
              headers: new Headers({ 'content-type': 'application/pdf' }),
              arrayBuffer: async () => new Uint8Array([1, 2]).buffer,
            } as Response);
      throw new Error('Unexpected request ' + path);
    },
  );
});
afterEach(() => jest.restoreAllMocks());

it('enforces schedule duration and delay bounds, and confirms a forfeit before posting it', async () => {
  setMatch('scheduled');
  await open();
  await press('schedule');
  await fill('duration', '1441');
  expect(screen.getByText(i18n.t('common.save'))).toBeDisabled();
  await fill('duration', '30');
  await fill('venue', ' Main hall ');
  await fill('station', '2');
  await fireEvent.press(screen.getByText(i18n.t('common.save')));
  await press('call');
  await fill('minutes', '15');
  expect(screen.getByText(t('delay'))).toBeDisabled();
  await fill('reason', 'Delayed train');
  await press('delay');
  await fireEvent.press(screen.getByLabelText('Bob: ' + t('expected')));
  await fireEvent.press(screen.getByRole('radio', { name: t('present') }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(screen.getByLabelText('Bob: ' + t('expected')));
  await fireEvent.press(screen.getByRole('radio', { name: t('forfeit') }));
  expect(posts('workflow').map((p) => p.action.kind)).toEqual([
    'schedule',
    'call',
    'delay',
    'attendance',
  ]);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  expect(posts('workflow').map((p) => p.action)).toEqual([
    {
      kind: 'schedule',
      scheduled_at: null,
      duration_minutes: 30,
      venue: 'Main hall',
      station: '2',
    },
    { kind: 'call' },
    { kind: 'delay', minutes: 15, reason: 'Delayed train' },
    {
      kind: 'attendance',
      participant_id: bob,
      status: 'present',
      reason: 'Delayed train',
    },
    {
      kind: 'attendance',
      participant_id: bob,
      status: 'forfeit',
      reason: 'Delayed train',
    },
  ]);
});

it('attaches an allowed document to a dispute, refusing invalid and canceled selections', async () => {
  view.can_manage = false;
  await open();
  await press('dispute');
  const asset = {
    lastModified: 1,
    name: 'Score sheet.pdf',
    uri: 'file://report',
    mimeType: 'application/pdf',
  };
  jest
    .mocked(DocumentPicker.getDocumentAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null })
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ ...asset, mimeType: 'text/plain' }],
    })
    .mockResolvedValue({ canceled: false, assets: [asset] });
  await press('attach');
  await press('attach');
  expect(screen.getByText(new RegExp(t('invalidFile')))).toBeOnTheScreen();
  await press('attach');
  await fireEvent.press(await screen.findByText('Score sheet.pdf ×'));
  expect(screen.queryByText('Score sheet.pdf ×')).toBeNull();
  await press('attach');
  await fill('reason', 'Signed sheet');
  await press('dispute');
  expect(posts('workflow').at(-1)?.action).toEqual({
    kind: 'dispute',
    submission_id: 'reported',
    reason: 'Signed sheet',
    evidence: ['evidence-id'],
  });
});

it('shares a dispute PDF, cleans up the local copy, and records the organizer decision', async () => {
  view.participant_id = null;
  view.workflow.disputes = [
    {
      id: 'claim',
      submission_id: 'reported',
      actor_id: bob,
      reason: 'Review requested',
      evidence: ['evidence-id'],
      created_at: '',
      decision: null,
    },
  ];
  await open();
  await press('disputes');
  await fireEvent.press(screen.getByText(t('attachment') + ' 1'));
  expect(Sharing.shareAsync).toHaveBeenCalledWith(
    'cache/evidence-evidence-id.pdf',
  );
  expect(mockWrite).toHaveBeenCalledWith(new Uint8Array([1, 2]));
  expect(mockDelete).toHaveBeenCalled();
  await fireEvent.press(
    screen.getByLabelText(new RegExp('^' + t('resolution') + ':')),
  );
  await fireEvent.press(screen.getByRole('radio', { name: t('rejectClaim') }));
  await fireEvent.press(
    screen.getByLabelText(new RegExp('^' + t('chosenReport') + ':')),
  );
  await fireEvent.press(screen.getByRole('radio', { name: /Alice/ }));
  await fill('reason', 'Verified official record');
  await press('resolve');
  expect(posts('workflow').at(-1)?.action).toEqual({
    kind: 'resolve',
    dispute_id: 'claim',
    submission_id: 'reported',
    accepted: false,
    reason: 'Verified official record',
  });
});

it('previews a finished result correction and requires acknowledgement before resetting subsequent matches', async () => {
  setMatch('finished');
  view.participant_id = null;
  await open();
  await press('correct');
  await fill('reason', 'Scorer correction');
  await fireEvent.changeText(
    await screen.findByLabelText('Alice · Placement'),
    '1',
  );
  await fireEvent.changeText(screen.getByLabelText('Bob · Placement'), '2');
  await press('preview');
  const apply = await screen.findByText(t('applyCorrection'));
  expect(apply).toBeDisabled();
  expect(posts('corrections')).toEqual([]);
  await press('acknowledge');
  await press('applyCorrection');
  const preview = posts('correction-preview')[0];
  expect(posts('corrections')).toEqual([
    {
      operation_id: 'evidence-id',
      revision: 'verified',
      reset_downstream: true,
      ...preview,
    },
  ]);
  await waitFor(() => expect(reload).toHaveBeenCalled());
});

it('displays the revision history and refreshes stale reports after a conflict', async () => {
  view.workflow.history = [
    {
      id: 'entry',
      actor_id: bob,
      action: 'match.corrected',
      reason: 'Score typo',
      created_at: '2025-01-02T09:00:00Z',
      before: {
        results: [{ participant_id: alice, rank: 1, games_won: 2, stats: {} }],
      },
      after: {},
    },
  ];
  await open();
  expect(screen.getByText('Map : Ascent')).toBeOnTheScreen();
  expect(screen.getByText('Eliminations : 3')).toBeOnTheScreen();
  rejectNext = true;
  await press('confirm');
  expect(
    screen.getByText(new RegExp(i18n.t('matches.conflict'))),
  ).toBeOnTheScreen();
  await press('refresh');
  await press('history');
  expect(screen.getByText('Score typo')).toBeOnTheScreen();
  expect(screen.getByText(new RegExp('Alice · 1 · 2'))).toBeOnTheScreen();
});

it.each([
  ['submit', 'ongoing', true, false, true],
  ['adjudicate', 'finished', false, true, true],
  ['adjudicate', 'ongoing', false, false, false],
  ['submit', 'finished', true, false, false],
] as const)(
  'opens the %s editor from a match action only when the current viewer may use it',
  async (section, status, participant, manage, allowed) => {
    setMatch(status);
    view.participant_id = participant ? bob : null;
    view.can_manage = manage;
    await render(<MatchWorkflowScreen section={section} />);
    await screen.findByText(t('independent'));
    if (allowed)
      expect(
        await screen.findByLabelText('Alice · Placement'),
      ).toBeOnTheScreen();
    else expect(screen.queryByLabelText('Alice · Placement')).toBeNull();
  },
);

it.each(['submit', 'adjudicate'] as const)(
  'records the authorized %s from the match workflow',
  async (kind) => {
    view.can_manage = kind === 'adjudicate';
    view.participant_id = kind === 'submit' ? bob : null;
    view.workflow.submissions = [];
    view.workflow.disputes =
      kind === 'adjudicate'
        ? [
            {
              id: 'claim',
              submission_id: null,
              actor_id: bob,
              reason: 'Missing report',
              evidence: [],
              created_at: '',
              decision: null,
            },
          ]
        : [];
    await open();
    if (kind === 'adjudicate') await press('disputes');
    await press(kind);
    if (kind === 'adjudicate') {
      const submit = screen.getAllByRole('button', { name: t(kind) }).at(-1)!;
      expect(submit).toBeDisabled();
      await fill('reason', 'Verified scores');
    } else {
      expect(screen.queryByLabelText(t('reason'))).toBeNull();
    }
    await fireEvent.changeText(
      await screen.findByLabelText('Alice · Placement'),
      '1',
    );
    await fireEvent.changeText(screen.getByLabelText('Bob · Placement'), '2');
    await fireEvent.press(
      screen.getAllByRole('button', { name: t(kind) }).at(-1)!,
    );
    await waitFor(() => expect(posts('workflow')).toHaveLength(1));
    const result = posts('workflow')[0];
    expect(result.action).toEqual({
      kind,
      ...(kind === 'adjudicate' ? { reason: 'Verified scores' } : {}),
      report: {
        games: [
          {
            attributes: {},
            results: [
              { participant_id: alice, rank: 1, stats: {} },
              { participant_id: bob, rank: 2, stats: {} },
            ],
          },
        ],
      },
    });
  },
);
