import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useSelectedJob } from '../context/SelectedJobContext';
import { useFailures } from '../hooks/useFailures';

const STATUSES = [
  '',
  'RECEIVED',
  'ANALYZING',
  'PATCHING',
  'VALIDATING',
  'AWAITING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'PR_CREATED',
  'FAILED',
];

interface FailureHistoryPageProps {
  mode?: 'failed' | 'passed';
}

export function FailureHistoryPage({ mode = 'failed' }: FailureHistoryPageProps) {
  const { setSelectedJobId } = useSelectedJob();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const { failures, loading, error, reload } = useFailures(search, statusFilter);

  const visibleFailures = failures.filter((f) =>
    mode === 'passed' ? f.sandbox_passed === true : f.sandbox_passed !== true,
  );

  const title = mode === 'passed' ? 'Passed Fixes' : 'CI/CD Failures';
  const subtitle =
    mode === 'passed'
      ? 'Runs whose generated patch passed baseline and patched sandbox tests.'
      : 'Unresolved, running, or failed jobs needing diagnosis or retry.';

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink sm:text-3xl">{title}</h1>
          <p className="mt-1.5 max-w-[65ch] text-sm text-ink-muted">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={reload}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink transition hover:border-[#C8C2B4] hover:bg-recessed active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative min-w-[240px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-subtle"
            aria-hidden="true"
          />
          <label htmlFor="failure-search" className="sr-only">
            Search jobs
          </label>
          <input
            id="failure-search"
            type="text"
            placeholder="Filter by repository, branch, workflow, or commit..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded border border-hairline bg-surface py-1.5 pl-9 pr-3 text-sm text-ink placeholder-ink-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div>
          <label htmlFor="failure-status-filter" className="sr-only">
            Filter by status
          </label>
          <select
            id="failure-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded border border-hairline bg-surface px-3 py-1.5 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          >
            <option value="">All statuses</option>
            {STATUSES.filter(Boolean).map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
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

      <div className="overflow-x-auto rounded border border-hairline bg-surface">
        {loading ? (
          <div className="p-6 text-sm text-ink-muted">Loading jobs...</div>
        ) : visibleFailures.length === 0 ? (
          <div className="p-8 text-sm text-ink-muted">
            {mode === 'passed'
              ? 'No sandbox-verified fixes recorded yet.'
              : 'No unresolved or failing jobs matching your filter.'}
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-hairline bg-recessed text-xs font-medium text-ink-muted">
              <tr>
                <th className="px-4 py-2.5">Job</th>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-4 py-2.5">Workflow / Branch</th>
                <th className="px-4 py-2.5">Sandbox</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {visibleFailures.map((f) => (
                <tr key={f.id} className="transition-colors hover:bg-canvas">
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-subtle whitespace-nowrap">
                    #{f.id}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span>{f.repository_name}</span>
                      {f.is_demo && (
                        <span className="rounded border border-hairline bg-recessed px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                          DEMO
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-xs text-ink-subtle">
                      {f.commit_sha.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-ink">
                    <div>{f.workflow_name}</div>
                    <div className="font-mono text-xs text-ink-muted">{f.branch}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                    {f.sandbox_passed === null ? (
                      <span className="text-ink-subtle">Pending</span>
                    ) : f.sandbox_passed ? (
                      <span className="font-medium text-[#166534]">Verified</span>
                    ) : (
                      <span className="font-medium text-[#9F1239]">Failed</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <StatusBadge status={f.status} />
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {f.pr_url && (
                        <a
                          href={f.pr_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-[#C1DEC9] bg-[#EFF6F1] px-2 py-1 font-mono text-xs font-medium text-[#166534] hover:bg-[#E1F0E5]"
                        >
                          PR #{f.pr_number} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <Link
                        to={`/failures/${f.id}`}
                        onClick={() => setSelectedJobId(f.id)}
                        className="rounded border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-accent transition hover:border-accent hover:bg-accent-tint"
                      >
                        Inspect
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
