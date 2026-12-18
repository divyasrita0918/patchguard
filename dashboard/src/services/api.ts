import type {
  DashboardStats,
  FailureDetail,
  FailureSummary,
  Repository,
  SystemStatus,
} from '../types';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';
const TOKEN_STORAGE_KEY = 'patchguard_api_token';

export function getStoredApiToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredApiToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const token = getStoredApiToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
    ...options,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore non-json error
    }
    throw new Error(detail);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const api = {
  getStatus: () => request<SystemStatus>('/status'),
  getStats: () => request<DashboardStats>('/stats'),

  listRepositories: () => request<Repository[]>('/repositories'),
  connectRepository: (payload: {
    full_name: string;
    default_branch: string;
    language: string;
    description?: string;
    is_allowed: boolean;
  }) =>
    request<Repository>('/repositories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRepository: (id: number, payload: { is_allowed?: boolean; is_active?: boolean }) =>
    request<Repository>(`/repositories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRepository: (id: number) =>
    request<void>(`/repositories/${id}`, { method: 'DELETE' }),
  scanRepository: (id: number, runSync = false) =>
    request<FailureDetail>(`/repositories/${id}/scan?run_sync=${runSync}`, {
      method: 'POST',
    }),

  listFailures: (params?: { q?: string; status?: string }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.status) sp.set('status', params.status);
    const qs = sp.toString();
    return request<FailureSummary[]>(`/failures${qs ? `?${qs}` : ''}`);
  },
  getFailure: (id: number | string) => request<FailureDetail>(`/failures/${id}`),
  retryFailure: (id: number) =>
    request<FailureDetail>(`/failures/${id}/retry`, { method: 'POST' }),

  submitApproval: (
    id: number,
    payload: {
      decision: 'approve' | 'reject';
      reviewer: string;
      comment?: string;
      confirmed: boolean;
      auto_create_pr?: boolean;
      override_failed_checks?: boolean;
    }
  ) =>
    request<FailureDetail>(`/failures/${id}/approval`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createPullRequest: (id: number, runSync = false) =>
    request<FailureDetail>(`/failures/${id}/pr?run_sync=${runSync}`, {
      method: 'POST',
    }),

  listPullRequests: () => request<FailureSummary[]>('/prs'),

  triggerDemo: (runSync = true) =>
    request<FailureDetail>(`/demo/trigger?run_sync=${runSync}`, {
      method: 'POST',
      body: JSON.stringify({
        repository_full_name: 'patchguard-demo/sample-python-app',
        branch: 'main',
        workflow_name: 'CI Pipeline',
      }),
    }),
};
