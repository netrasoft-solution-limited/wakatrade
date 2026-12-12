import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';

export type Loaded<T> = {
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  /** Fetch again (e.g. after an action), keeping the current data on screen meanwhile. */
  reload: () => Promise<T | undefined>;
  /** Replace the data with a response the server already returned. */
  set: (data: T) => void;
};

/** GETs `path` (null to skip) and refetches when it changes. Stale responses are dropped. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError>();
  const [loading, setLoading] = useState(path !== null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (path === null) return undefined;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (mine === seq.current) {
        setData(d);
        setError(undefined);
      }
      return d;
    } catch (e) {
      if (mine === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, undefined, String(e), {}));
      return undefined;
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setData(undefined);
    void load();
  }, [load]);

  return { data, error, loading, reload: load, set: setData };
}
