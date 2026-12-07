import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCountdown } from './use-countdown'

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms) })
}

describe('useCountdown', () => {
  const start = Date.UTC(2026, 0, 1, 12)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(start)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('switches from minute estimates to seconds and periodically rechecks expiry', () => {
    const onExpiry = vi.fn()
    const deadline = new Date(start + 61_000).toISOString()
    const { result, unmount } = renderHook(() => useCountdown(deadline, onExpiry))

    expect(result.current).toBe(120)
    advance(1_000)
    expect(result.current).toBe(60)
    advance(59_000)
    expect(result.current).toBe(1)
    expect(onExpiry).not.toHaveBeenCalled()

    advance(1_000)
    expect(result.current).toBe(0)
    expect(onExpiry).toHaveBeenCalledTimes(1)
    advance(14_000)
    expect(onExpiry).toHaveBeenCalledTimes(1)
    advance(1_000)
    expect(onExpiry).toHaveBeenCalledTimes(2)
    unmount()
    advance(15_000)
    expect(onExpiry).toHaveBeenCalledTimes(2)
  })

  it('uses the latest callback and cancels polling when the deadline is removed', () => {
    const first = vi.fn()
    const latest = vi.fn()
    const deadline = new Date(start + 2_000).toISOString()
    const { result, rerender } = renderHook(
      ({ value, callback }: { value: string | null; callback: () => void }) => useCountdown(value, callback),
      { initialProps: { value: deadline as string | null, callback: first } },
    )

    rerender({ value: deadline, callback: latest })
    advance(2_000)
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
    rerender({ value: null, callback: latest })
    expect(result.current).toBeNull()
    advance(15_000)
    expect(latest).toHaveBeenCalledTimes(1)
  })
})
