import { useCallback, useEffect, useRef, useState } from 'react';
import { useSelectedJob } from '../context/SelectedJobContext';
import { api } from '../services/api';
import type { FailureDetail, FailureSummary, JobStatus } from '../types';

const POLL_INTERVAL_MS = 3000;

const ACTIVE_STATUSES: ReadonlySet<JobStatus> = new Set([
  'RECEIVED',
  'ANALYZING',
  'PATCHING',
  'VALIDATING',
  'APPROVED',
]);

function isActiveStatus(status: JobStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

/**
 * Manages initial/manual loading and non-overlapping 3-second background
 * polling while `isActive` is true, without toggling `loading` during polls.
 */
function usePolledFetch<T>(
  fetcher: () => Promise<T>,
  onSuccess: (data: T) => void,
  errorFallback: string,
  isActive: boolean,
  enabled = true,
) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const activeRequestsRef = useRef(0);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const execute = useCallback(
    async (background: boolean) => {
      if (!enabled) {
        if (!background) {
          requestSeqRef.current += 1;
          setLoading(false);
        }
        return;
      }

      // Skip overlapping background ticks if a request is already in flight.
      if (background && activeRequestsRef.current > 0) return;

      const seq = ++requestSeqRef.current;
      activeRequestsRef.current += 1;

      if (!background) {
        setLoading(true);
        setError(null);
      }

      try {
        const data = await fetcher();
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        onSuccess(data);
        setError(null);
      } catch (err) {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : errorFallback);
      } finally {
        activeRequestsRef.current -= 1;
        if (!background && mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [enabled, fetcher, onSuccess, errorFallback],
  );

  const reload = useCallback(() => execute(false), [execute]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!enabled || !isActive) return;

    const intervalId = window.setInterval(() => {
      void execute(true);
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [enabled, isActive, execute]);

  return { loading, error, reload };
}

export function useFailures(search?: string, statusFilter?: string) {
  const [failures, setFailures] = useState<FailureSummary[]>([]);

  const fetcher = useCallback(
    () => api.listFailures({ q: search, status: statusFilter }),
    [search, statusFilter],
  );
  const hasActiveFailure = failures.some((f) => isActiveStatus(f.status));

  const { loading, error, reload } = usePolledFetch(
    fetcher,
    setFailures,
    'Failed to load failures',
    hasActiveFailure,
  );

  return { failures, loading, error, reload };
}

export function useFailureDetail(id?: string | number) {
  const [failure, setFailure] = useState<FailureDetail | null>(null);

  const fetcher = useCallback(() => api.getFailure(id!), [id]);
  const isActive = Boolean(id && failure && isActiveStatus(failure.status));

  const { loading, error, reload } = usePolledFetch(
    fetcher,
    setFailure,
    'Failed to load failure details',
    isActive,
    Boolean(id),
  );

  return { failure, setFailure, loading, error, reload };
}

export function useInspectedFailure(routeId?: string, preferAwaitingApproval = false) {
  const { selectedJobId, setSelectedJobId } = useSelectedJob();
  const { failures, reload: reloadList } = useFailures();

  useEffect(() => {
    if (routeId) {
      const parsed = Number(routeId);
      if (!Number.isNaN(parsed) && parsed !== selectedJobId) {
        setSelectedJobId(parsed);
      }
      return;
    }
    if (!selectedJobId && failures.length > 0) {
      const preferred = preferAwaitingApproval
        ? failures.find((f) => f.status === 'AWAITING_APPROVAL')
        : undefined;
      setSelectedJobId((preferred || failures[0]).id);
    }
  }, [routeId, selectedJobId, setSelectedJobId, failures, preferAwaitingApproval]);

  const activeId = routeId ? Number(routeId) : selectedJobId;
  const detail = useFailureDetail(activeId ?? undefined);

  return {
    failures,
    selectedId: activeId,
    setSelectedId: setSelectedJobId,
    reloadList,
    ...detail,
  };
}
