import { useEffect } from 'react';

export function usePredictionDeadline(
  deadline: string | null | undefined,
  reload: (refresh?: boolean, afterPending?: boolean) => unknown,
) {
  useEffect(() => {
    if (!deadline) return;
    const remaining = Date.parse(deadline) - Date.now();
    // Refresh from the server at the deadline. The device clock never locks writes.
    if (
      !Number.isFinite(remaining) ||
      remaining < 0 ||
      remaining > 2_147_483_647
    )
      return;
    const timer = setTimeout(() => void reload(true, true), remaining);
    return () => clearTimeout(timer);
  }, [deadline, reload]);
}
