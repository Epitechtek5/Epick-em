import { fireEvent, render, screen } from '@testing-library/react-native';
import { MatchBracket } from '@/components/matches/MatchBracket';
import type { Match } from '@/features/matches/types';
import { fitBracketScale, layoutBracket } from '@/features/matches/bracket';
import i18n from '@/i18n';
import { context, match } from './fixtures/match-games';

type Touch = {
  translationX?: number;
  translationY?: number;
  focalX?: number;
  focalY?: number;
  scale?: number;
};
type Listener = (event: Touch) => void;
const mockGestures = {} as Record<
  'pan' | 'pinch',
  { start: Listener; update: Listener }
>;
let mockStyle: () => {
  transform: [
    { translateX: number },
    { translateY: number },
    { scale: number },
  ];
};
jest.mock('react-native-gesture-handler', () => {
  function gesture(kind: 'pan' | 'pinch') {
    const handlers = {
      start: (_event: Touch) => {},
      update: (_event: Touch) => {},
    };
    mockGestures[kind] = handlers;
    return {
      minDistance() {
        return this;
      },
      onStart(callback: Listener) {
        handlers.start = callback;
        return this;
      },
      onUpdate(callback: Listener) {
        handlers.update = callback;
        return this;
      },
    };
  }
  return {
    Gesture: {
      Pan: () => gesture('pan'),
      Pinch: () => gesture('pinch'),
      Simultaneous: () => ({}),
    },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  };
});
jest.mock('react-native-reanimated', () => {
  const mock = jest.requireActual('react-native-reanimated/mock');
  return {
    ...mock,
    default: mock.default,
    useSharedValue: (initial: number) => {
      const value = jest.requireActual('react').useRef(initial);
      return {
        get: () => value.current,
        set: (next: number) => {
          value.current = next;
        },
      };
    },
    useAnimatedStyle: (style: typeof mockStyle) => {
      const rendered = style();
      if (rendered.transform?.[2]?.scale !== undefined) mockStyle = style;
      return rendered;
    },
  };
});
const matches: Match[] = [
  {
    ...match,
    id: 'opening',
    bracket: 'winners',
    next_match_id: 'final',
    loser_next_match_id: 'lower',
  },
  { ...match, id: 'lower', bracket: 'losers', next_match_id: 'final' },
  { ...match, id: 'final', bracket: 'grand_final', round: 2 },
];
const transform = () => mockStyle().transform;
const zoom = () => transform()[2].scale;

it('fits the graph or a single region, clamps gesture zoom and panning, and resets the viewport', async () => {
  await i18n.changeLanguage('en');
  const open = jest.fn();
  await render(
    <MatchBracket context={{ matches, names: context.names }} open={open} />,
  );
  const canvas = screen.getByLabelText('Interactive tournament bracket');
  const layout = (width: number, height: number) =>
    fireEvent(canvas, 'layout', { nativeEvent: { layout: { width, height } } });
  await layout(0, 0);
  await fireEvent.press(screen.getByTestId('bracket-zoom-in'));
  expect(zoom()).toBe(1);
  const width = 320,
    height = 400;
  const graph = layoutBracket(matches);
  const fit = fitBracketScale(width, height, graph.width, graph.height);
  await layout(width, height);
  expect(zoom()).toBeCloseTo(fit);
  await fireEvent.press(screen.getByTestId('bracket-reset-zoom'));
  expect(zoom()).toBe(1);
  await fireEvent.press(screen.getByTestId('bracket-zoom-out'));
  expect(zoom()).toBeCloseTo(0.8);
  await fireEvent.press(screen.getByTestId('bracket-zoom-in'));
  expect(zoom()).toBeCloseTo(1);
  mockGestures.pinch.start({ focalX: 160, focalY: 200 });
  mockGestures.pinch.update({ focalX: 160, focalY: 200, scale: 10 });
  expect(zoom()).toBe(2.5);
  mockGestures.pan.start({});
  mockGestures.pan.update({ translationX: 10000, translationY: 10000 });
  expect(transform().slice(0, 2)).toEqual([
    { translateX: 32 },
    { translateY: 32 },
  ]);
  mockGestures.pan.update({ translationX: -10000, translationY: -10000 });
  expect(transform()[0].translateX).toBeCloseTo(width - graph.width * 2.5 - 32);
  await fireEvent.press(
    screen.getByLabelText(
      i18n.t('matches.focusRegion', {
        region: i18n.t('matches.region.losers'),
      }),
    ),
  );
  const lower = graph.regions.find((r) => r.region === 'losers')!;
  expect(zoom()).toBeCloseTo(
    fitBracketScale(width, height, lower.width, lower.height),
  );
  await fireEvent.press(screen.getByTestId('bracket-fit'));
  expect(zoom()).toBeCloseTo(fit);
  await fireEvent.press(screen.getAllByLabelText(/^Match /)[0]);
  expect(open).toHaveBeenCalledWith('opening');
});
