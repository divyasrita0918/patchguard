import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { FailureDetail, FailureSummary } from '../types';

export function useFailures(search?: string, statusFilter?: string) {
  const [failures, setFailures] = useState<FailureSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listFailures({ q: search, status: statusFilter });
      setFailures(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load failures');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { failures, loading, error, reload };
}

export function useFailureDetail(id?: string | number) {
  const [failure, setFailure] = useState<FailureDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.getFailure(id);
      setFailure(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load failure details');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { failure, setFailure, loading, error, reload };
}
