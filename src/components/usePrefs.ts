import { useCallback, useEffect, useState } from 'react';
import {
  applyTheme,
  DEFAULTS,
  loadPrefs,
  savePrefs,
  subscribeSystemTheme,
} from '@/lib/storage';
import type { Prefs } from '@/lib/types';

export function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadPrefs().then((next) => {
      if (!alive) return;
      setPrefs(next);
      applyTheme(next.theme);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => subscribeSystemTheme(() => applyTheme(prefs.theme)), [prefs.theme]);

  const patchPrefs = useCallback((patch: Partial<Prefs>) => {
    if (patch.theme !== undefined) applyTheme(patch.theme);
    setPrefs((prev) => ({ ...prev, ...patch }));
    void savePrefs(patch);
  }, []);

  return { prefs, setPrefs, loaded, patchPrefs };
}
