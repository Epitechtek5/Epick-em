import { useSyncExternalStore } from 'react';

let available = true;
let outage = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setAvailable(value: boolean) {
  if (value === available) return;
  available = value;
  for (const listener of listeners) listener();
}

export const isApiAvailable = () => available;
export const currentOutage = () => outage;
export function reportUnavailable() {
  if (available) outage++;
  setAvailable(false);
}
export function confirmReachability(requestOutage: number) {
  // A response already in flight at disconnect cannot confirm recovery.
  if (requestOutage === outage) setAvailable(true);
}
export function useApiAvailable() {
  return useSyncExternalStore(subscribe, isApiAvailable, isApiAvailable);
}
