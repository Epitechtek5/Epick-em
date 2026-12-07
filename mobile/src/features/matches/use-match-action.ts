import { isApiAvailable, useApiAvailable } from '@/lib/api-availability';
import { useEffect, useRef, useState } from 'react';
import { matchError } from './context';
export function useMatchAction(readOnly = false) {
  const available = useApiAvailable();
  const readOnlyRef = useRef(readOnly);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(operation: () => Promise<void>) {
    if (lock.current || readOnlyRef.current || !isApiAvailable()) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (e) {
      setError(matchError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy: busy || readOnly || !available, error, run, setError };
}
