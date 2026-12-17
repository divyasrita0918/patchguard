import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  Clock,
  FolderGit2,
  GitPullRequest,
  Play,
  RefreshCw,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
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
  const navigate = useNavigate();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recent, setRecent] = useState<FailureSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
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
    // Skip overlapping background ticks if a request is already in flight.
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

  const handleTriggerDemo = async () => {
    setTriggering(true);
    setError(null);
    try {
      const created = await api.triggerDemo(true);
      await loadData();
      navigate(`/failures/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger demo pipeline');
    } finally {
      setTriggering(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Overview Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Real-time CI/CD failure detection, AI diagnosis, sandbox validation, and PR generation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={loadData}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button
            onClick={handleTriggerDemo}
            disabled={triggering}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {triggering ? 'Running Demo Pipeline...' : 'Run Sample Repo Demo'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-4 text-sm text-red-300">
          {error}
        </div>
      )}

      {loading && !stats ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
          ))}
        </div>
      ) : (
        stats && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              title="Connected Repos"
              value={stats.total_repositories}
              icon={FolderGit2}
              accent="text-sky-400"
            />
            <StatCard
              title="Total Failures"
              value={stats.total_failures}
              icon={Activity}
              accent="text-indigo-400"
            />
            <StatCard
              title="Awaiting Approval"
              value={stats.awaiting_approval}
              icon={Clock}
              accent="text-amber-400"
            />
            <StatCard
              title="PRs Created"
              value={stats.prs_created}
              subtitle={`${stats.success_rate}% sandbox pass rate`}
              icon={GitPullRequest}
              accent="text-emerald-400"
            />
          </div>
        )
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-white">Recent CI/CD Failures</h2>
          <Link to="/failures" className="text-xs font-medium text-emerald-400 hover:underline">
            View all history →
          </Link>
        </div>
        {recent.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No CI/CD failures recorded yet. Click{' '}
            <span className="font-semibold text-emerald-400">Run Sample Repo Demo</span> to execute an
            end-to-end automated repair job.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {recent.map((f) => (
              <Link
                key={f.id}
                to={`/failures/${f.id}`}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-slate-800/40"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-white">{f.repository_name}</span>
                    {f.is_demo && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        DEMO
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    #{f.id} · {f.workflow_name} · branch <code className="text-slate-300">{f.branch}</code>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {f.sandbox_passed !== null && (
                    <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${f.sandbox_passed ? 'text-emerald-400' : 'text-rose-400'}`}
                      />
                      Sandbox
                    </span>
                  )}
                  <StatusBadge status={f.status} />
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  title,
  value,
  subtitle,
  icon: Icon,
  accent,
}: {
  title: string;
  value: number;
  subtitle?: string;
  icon: typeof Activity;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">{title}</span>
        <Icon className={`h-5 w-5 ${accent}`} />
      </div>
      <div className="mt-3 text-3xl font-bold text-white">{value}</div>
      {subtitle && <div className="mt-1 text-xs text-slate-400">{subtitle}</div>}
    </div>
  );
}
