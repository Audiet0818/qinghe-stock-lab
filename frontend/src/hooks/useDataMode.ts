import { useCallback, useEffect, useState } from 'react';
import type { Mode } from '../types';

const MODE_KEY = 'qinghe.mode.v1';

function readMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === 'demo' ? 'demo' : 'live';
  } catch {
    return 'live';
  }
}

export function useDataMode() {
  const [mode, setModeState] = useState<Mode>(readMode);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage unavailable — the session still keeps the selected mode */
    }
  }, [mode]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === MODE_KEY) setModeState(readMode());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const setMode = useCallback((next: Mode) => setModeState(next), []);

  return { mode, setMode };
}
