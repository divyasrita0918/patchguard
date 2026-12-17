import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Clock,
  FolderGit2,
  GitPullRequest,
  RefreshCw,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useSelectedJob } from '../context/SelectedJobContext';
import { api } from '../services/api';
import type { DashboardStats, FailureSummary, JobStatus } from '../types';

const POLL_INTERVAL_MS = 3000;

const ACTIVE_STATUSES: ReadonlySet<JobStatus> = new Set([
  'RECEIVED',
  'ANALYZING',
  'PATCHING',
  'VALIDATING',
]);

export function OverviewPage() {
  const { setSelectedJobId } = useSelectedJob();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recent, setRecent] = useState<FailureSummary[]>([]);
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

  const fetchData = useCallback(async (background: boolean) => {
    if (background && activeRequestsRef.current > 0) return;

    const seq = ++requestSeqRef.current;
    activeRequestsRef.current += 1;

    if (!background) {
      setLoading(true);
      setError(null);
    }

    try {
      const [s, f] = await Promise.all([api.getStats(), api.listFailures()]);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setStats(s);
      setRecent(f.slice(0, 6));
      setError(null);
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load dashboard overview');
    } finally {
      activeRequestsRef.current -= 1;
      if (!background && mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const loadData = useCallback(() => fetchData(false), [fetchData]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const hasActiveRecent = recent.some((f) => ACTIVE_STATUSES.has(f.status));

  useEffect(() => {
    if (!hasActiveRecent) return;
    const intervalId = window.setInterval(() => {
      void fetchData(true);
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [hasActiveRecent, fetchData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track failed builds, inspect fixes and review pending approvals.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData} disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <RefreshCw className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {loading && !stats ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : (
        stats && (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              to="/repositories"
              title="Repositories"
              value={stats.total_repositories}
              icon={FolderGit2}
              accent="bg-sky-50 text-sky-600"
            />
            <StatCard
              to="/failures"
              title="Tracked failures"
              value={stats.total_failures}
              icon={Activity}
              accent="bg-indigo-50 text-indigo-600"
            />
            <StatCard
              to="/approval"
              title="Needs review"
              value={stats.awaiting_approval}
              highlight={stats.awaiting_approval > 0}
              icon={Clock}
              accent="bg-amber-50 text-amber-600"
            />
            <StatCard
              to="/pull-requests"
              title="PRs created"
              value={stats.prs_created}
              subtitle={`${stats.success_rate}% sandbox pass rate`}
              icon={GitPullRequest}
              accent="bg-emerald-50 text-emerald-600"
            />
          </div>
        )
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Recent pipeline runs</h2>
            {hasActiveRecent && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700 ring-1 ring-sky-200">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                Live
              </span>
            )}
          </div>
          <Link
            to="/failures"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-500 focus-visible:outline-none focus-visible:underline"
          >
            All failures <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {!stats ? (
          <p role="status" className="p-10 text-center text-sm text-slate-600">
            {loading ? 'Loading runs...' : 'Runs unavailable. Use Refresh to try again.'}
          </p>
        ) : recent.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <FolderGit2 className="mx-auto mb-3 h-7 w-7 text-indigo-500" aria-hidden="true" />
            <p className="font-semibold text-slate-900">No failures recorded yet</p>
            {stats.total_repositories ? 'Failed runs will appear here.' : (
              <Link to="/repositories" className="mt-4 inline-flex rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700">
                Connect a repository
              </Link>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {recent.map((f) => (
              <div
                key={f.id}
                className="flex flex-col gap-3 px-4 sm:px-5 md:flex-row md:items-center md:justify-between py-3.5 transition-colors hover:bg-slate-50"
              >
                <Link
                  to={`/failures/${f.id}`}
                  onClick={() => setSelectedJobId(f.id)}
                  className="min-w-0 flex-1 [overflow-wrap:anywhere] hover:text-indigo-600"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">#{f.id}</span>
                    <span className="truncate font-medium text-slate-900">{f.repository_name}</span>
                    {f.is_demo && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        DEMO
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{f.workflow_name}</span>
                    <span aria-hidden="true">·</span>
                    <code className="text-slate-700">{f.branch}</code>
                    <span aria-hidden="true">·</span>
                    <code className="text-slate-600">{f.commit_sha.slice(0, 7)}</code>
                  </div>
                </Link>

                <div className="flex flex-wrap items-center gap-3">
                  {f.sandbox_passed !== null && (
                    <span
                      className={`text-xs font-medium ${
                        f.sandbox_passed ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {f.sandbox_passed ? 'Fix Verified' : 'Fix Failed'}
                    </span>
                  )}
                  <StatusBadge status={f.status} />
                  {f.status === 'AWAITING_APPROVAL' ? (
                    <Link
                      to="/approval"
                      onClick={() => setSelectedJobId(f.id)}
                      className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      Review
                    </Link>
                  ) : (
                    <Link
                      to={`/failures/${f.id}`}
                      onClick={() => setSelectedJobId(f.id)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Inspect
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  to,
  title,
  value,
  subtitle,
  icon: Icon,
  accent,
  highlight = false,
}: {
  to: string;
  title: string;
  value: number;
  subtitle?: string;
  icon: typeof Activity;
  accent: string;
  highlight?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`group rounded-xl border p-3 sm:p-5 shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        highlight
          ? 'border-amber-300 bg-amber-50/70 hover:border-amber-400'
          : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-600">
          {title}
        </span>
        <Icon className={`h-8 w-8 shrink-0 rounded-lg p-1.5 ${accent}`} aria-hidden="true" />
      </div>
      <div className="mt-2.5 text-3xl font-bold tabular-nums text-slate-900">{value}</div>
      {subtitle && <div className="mt-1 text-xs text-slate-500">{subtitle}</div>}
    </Link>
  );
}
