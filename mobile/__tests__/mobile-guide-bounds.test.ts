import {
  observeTourTarget,
  sameBox,
  visibleTourTarget,
} from '@/features/guide/bounds';

it('follows layout shifts after navigation settles and stops when the tour closes', () => {
  jest.useFakeTimers();
  try {
    let foreground = true;
    let top = 100;
    const positions: number[] = [];
    const stop = observeTourTarget(
      () => positions.push(top),
      () => foreground,
    );
    jest.advanceTimersByTime(600);
    expect(positions).toContain(100);
    top = 220;
    jest.advanceTimersByTime(300);
    expect(positions.at(-1)).toBe(220);
    foreground = false;
    const count = positions.length;
    jest.advanceTimersByTime(1000);
    stop();
    foreground = true;
    jest.advanceTimersByTime(1000);
    expect(positions).toHaveLength(count);
  } finally {
    jest.useRealTimers();
  }
});

it('redraws only a new or moved highlight', () => {
  const box = { left: 0, top: 24, width: 80, height: 48 };
  expect(sameBox(undefined, box)).toBe(false);
  expect(sameBox(box, { ...box })).toBe(true);
  expect(sameBox(box, { ...box, top: 116 })).toBe(false);
  expect(sameBox(box, null)).toBe(false);
  expect(sameBox(null, null)).toBe(true);
});

const overlay = { left: 0, top: 0, width: 360, height: 800 };

it.each([0, 24, -24])(
  'uses the same coordinate system as the overlay at y=%d',
  (origin) => {
    const target = { left: 18, top: 330, width: 324, height: 54 };
    expect(
      visibleTourTarget(
        { ...target, top: target.top + origin },
        { ...overlay, top: origin },
      ),
    ).toEqual(target);
  },
);

it('clips a partially visible target and hides targets entirely outside the viewport', () => {
  expect(
    visibleTourTarget({ left: -12, top: -12, width: 200, height: 54 }, overlay),
  ).toEqual({ left: 0, top: 0, width: 188, height: 42 });
  expect(
    visibleTourTarget(
      { left: 350, top: 790, width: 54, height: 54 },
      { ...overlay, left: 20 },
    ),
  ).toEqual({ left: 330, top: 790, width: 30, height: 10 });
  expect(
    visibleTourTarget({ left: 0, top: 805, width: 56, height: 54 }, overlay),
  ).toBeNull();
  expect(
    visibleTourTarget({ left: 361, top: 16, width: 56, height: 54 }, overlay),
  ).toBeNull();
});
