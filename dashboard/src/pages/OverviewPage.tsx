import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Play, RefreshCw } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useSelectedJob } from '../context/SelectedJobContext';
import { api } from '../services/api';
import type { DashboardStats, FailureSummary, JobStatus, SystemStatus } from '../types';

const POLL_INTERVAL_MS = 3000;

const ACTIVE_STATUSES: ReadonlySet<JobStatus> = new Set([
  'RECEIVED',
  'ANALYZING',
  'PATCHING',
  'VALIDATING',
  'APPROVED',
]);

interface OverviewCache {
  stats: DashboardStats;
  status: SystemStatus | null;
  recent: FailureSummary[];
  awaitingList: FailureSummary[];
}

let overviewCache: OverviewCache | null = null;

export function OverviewPage() {
  const { setSelectedJobId } = useSelectedJob();
  const [stats, setStats] = useState<DashboardStats | null>(() => overviewCache?.stats ?? null);
  const [status, setStatus] = useState<SystemStatus | null>(() => overviewCache?.status ?? null);
  const [recent, setRecent] = useState<FailureSummary[]>(() => overviewCache?.recent ?? []);
  const [awaitingList, setAwaitingList] = useState<FailureSummary[]>(
    () => overviewCache?.awaitingList ?? [],
  );
  const [loading, setLoading] = useState(() => overviewCache === null);
  const [runningDemo, setRunningDemo] = useState(false);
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

  const fetchData = useCallback(async (background: boolean, refreshStatus = false) => {
    if (background && activeRequestsRef.current > 0) return;

    const seq = ++requestSeqRef.current;
    activeRequestsRef.current += 1;

    if (!background) {
      setLoading(true);
      setError(null);
    }

    try {
      const needsStatus = refreshStatus || overviewCache?.status == null;
      const [s, f, st] = await Promise.all([
        api.getStats(),
        api.listFailures(),
        needsStatus ? api.getStatus() : Promise.resolve(overviewCache?.status ?? null),
      ]);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      const nextRecent = f.slice(0, 5);
      const nextAwaiting = f.filter((item) => item.status === 'AWAITING_APPROVAL').slice(0, 4);
      overviewCache = {
        stats: s,
        status: st,
        recent: nextRecent,
        awaitingList: nextAwaiting,
      };
      setStats(s);
      setStatus(st);
      setRecent(nextRecent);
      setAwaitingList(nextAwaiting);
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

  const loadData = useCallback(() => fetchData(false, true), [fetchData]);

  const handleRunDemo = async () => {
    setRunningDemo(true);
    setError(null);
    try {
      const created = await api.triggerDemo(false);
      setSelectedJobId(created.id);
      await fetchData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger sample repo demo');
    } finally {
      setRunningDemo(false);
    }
  };

  useEffect(() => {
    void fetchData(overviewCache !== null);
  }, [fetchData]);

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
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink sm:text-3xl">Overview</h1>
          <p className="mt-1 max-w-[65ch] text-sm text-ink-muted">
            Failed workflow runs and repairs queued for review.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status?.demo_mode_active && (
            <button
              type="button"
              onClick={handleRunDemo}
              disabled={runningDemo}
              className="inline-flex items-center gap-1.5 rounded bg-accent px-3 py-1.5 text-xs font-semibold text-surface transition hover:bg-accent-hover active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {runningDemo ? 'Running Demo...' : 'Run Sample Repo Demo'}
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink transition hover:border-[#C8C2B4] hover:bg-recessed active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {error}
        </div>
      )}

      {/* Editorial hairline metric rule — no boxed icon cards */}
      {loading && !stats ? (
        <div className="grid grid-cols-2 border-y border-hairline py-5 sm:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="space-y-2 px-4">
              <div className="h-3 w-20 rounded bg-recessed" />
              <div className="h-8 w-12 rounded bg-recessed" />
            </div>
          ))}
        </div>
      ) : (
        stats && (
          <div className="grid grid-cols-2 divide-y divide-hairline border-y border-hairline sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <MetricCell to="/repositories" label="Repositories" value={stats.total_repositories} />
            <MetricCell to="/failures" label="Tracked runs" value={stats.total_failures} />
            <MetricCell
              to="/approval"
              label="Awaiting review"
              value={stats.awaiting_approval}
              accent={stats.awaiting_approval > 0}
            />
            <MetricCell
              to="/pull-requests"
              label="PRs opened"
              value={stats.prs_created}
              note={`${stats.success_rate}% sandbox pass`}
            />
          </div>
        )
      )}

      {/* Asymmetric 8/4 editorial split */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <section className="lg:col-span-8">
          <div className="flex items-baseline justify-between pb-2.5">
            <h2 className="text-xs font-medium text-ink-muted">Recent runs</h2>
            <Link
              to="/failures"
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover focus-visible:outline-none focus-visible:underline"
            >
              All runs <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {!stats ? (
            <p role="status" className="border-t border-hairline py-8 text-sm text-ink-muted">
              {loading ? 'Loading runs...' : 'Runs unavailable. Use Refresh to retry.'}
            </p>
          ) : recent.length === 0 ? (
            <div className="border-t border-hairline py-10 text-sm text-ink-muted">
              <p className="font-medium text-ink">No workflow runs recorded yet.</p>
              <p className="mt-1 max-w-[60ch]">
                {stats.total_repositories
                  ? 'Failed CI runs from connected repositories will appear here automatically.'
                  : 'Connect a GitHub repository to start watching CI workflow failures.'}
              </p>
              {!stats.total_repositories && (
                <Link
                  to="/repositories"
                  className="mt-4 inline-flex rounded bg-accent px-3.5 py-2 text-xs font-semibold text-surface hover:bg-accent-hover"
                >
                  Connect repository
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-hairline rounded border border-hairline bg-surface">
              {recent.map((f) => (
                <div
                  key={f.id}
                  className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-canvas sm:flex-row sm:items-center sm:justify-between"
                >
                  <Link
                    to={`/failures/${f.id}`}
                    onClick={() => setSelectedJobId(f.id)}
                    className="group min-w-0 flex-1 focus-visible:outline-none"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-ink-subtle">#{f.id}</span>
                      <span className="truncate text-sm font-medium text-ink group-hover:text-accent">
                        {f.repository_name}
                      </span>
                      {f.is_demo && (
                        <span className="rounded border border-hairline bg-recessed px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                          DEMO
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-ink-muted">
                      <span>{f.branch}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-ink-subtle">{f.commit_sha.slice(0, 7)}</span>
                    </div>
                  </Link>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <StatusBadge status={f.status} />
                    {f.status === 'AWAITING_APPROVAL' ? (
                      <Link
                        to="/approval"
                        onClick={() => setSelectedJobId(f.id)}
                        className="rounded bg-accent px-2.5 py-1 text-xs font-semibold text-surface transition hover:bg-accent-hover active:translate-y-px"
                      >
                        Review
                      </Link>
                    ) : (
                      <Link
                        to={`/failures/${f.id}`}
                        onClick={() => setSelectedJobId(f.id)}
                        className="rounded border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-ink transition hover:border-[#C8C2B4] hover:bg-recessed"
                      >
                        Inspect
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="space-y-6 lg:col-span-4 lg:border-l lg:border-hairline lg:pl-8">
          <div>
            <div className="flex items-baseline justify-between pb-2.5">
              <h2 className="text-xs font-medium text-ink-muted">Ready for review</h2>
              <Link
                to="/approval"
                className="text-xs font-medium text-accent hover:text-accent-hover"
              >
                Open queue
              </Link>
            </div>
            {awaitingList.length === 0 ? (
              <p className="border-t border-hairline pt-3 text-xs leading-relaxed text-ink-muted">
                No validated patches waiting in the approval queue.
              </p>
            ) : (
              <div className="divide-y divide-hairline border-t border-hairline">
                {awaitingList.map((job) => (
                  <div key={job.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <span className="font-mono text-ink-subtle">#{job.id}</span>
                        <span className="truncate">{job.repository_name}</span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                        {job.branch} · {job.sandbox_passed ? 'Sandbox passed' : 'Needs check'}
                      </div>
                    </div>
                    <Link
                      to="/approval"
                      onClick={() => setSelectedJobId(job.id)}
                      aria-label={`Review job #${job.id}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-hairline bg-surface px-2 py-1 text-xs font-medium text-accent hover:border-accent hover:bg-accent-tint"
                    >
                      Approve
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          {stats && (
            <div className="border-t border-hairline pt-5">
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-medium text-ink-muted">Sandbox pass rate</span>
                <span className="font-mono font-semibold tabular-nums text-ink">
                  {stats.success_rate}%
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-recessed">
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, stats.success_rate))}%` }}
                />
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function MetricCell({
  to,
  label,
  value,
  note,
  accent = false,
}: {
  to: string;
  label: string;
  value: number;
  note?: string;
  accent?: boolean;
}) {
  return (
    <Link
      to={to}
      className="group block px-4 py-4 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-5 sm:py-5"
    >
      <div className="text-xs font-medium text-ink-muted group-hover:text-ink">
        {label}
      </div>
      <div
        className={`mt-1 font-display text-3xl font-semibold tabular-nums sm:text-4xl ${
          accent ? 'text-accent' : 'text-ink'
        }`}
      >
        {value}
      </div>
      {note && <div className="mt-1 text-[11px] text-ink-subtle">{note}</div>}
    </Link>
  );
}
