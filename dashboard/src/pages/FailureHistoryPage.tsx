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
      ? 'Failures whose generated patches passed sandbox validation.'
      : 'Unresolved, active, or failed repair jobs requiring attention.';

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            {title}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="failure-search" className="sr-only">
            Search jobs
          </label>
          <input
            id="failure-search"
            type="text"
            placeholder="Search by repository, branch, workflow, or commit..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">All Statuses</option>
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
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading jobs...</div>
        ) : visibleFailures.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {mode === 'passed'
              ? 'No sandbox-verified fixes yet.'
              : 'No failing or pending jobs right now.'}
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Job</th>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-4 py-2.5">Workflow / Branch</th>
                <th className="px-4 py-2.5">Patch Fix</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleFailures.map((f) => (
                <tr key={f.id} className="transition-colors hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">#{f.id}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <span>{f.repository_name}</span>
                      {f.is_demo && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          DEMO
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-xs text-slate-500">
                      {f.commit_sha.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-700">
                    <div>{f.workflow_name}</div>
                    <div className="font-mono text-xs text-slate-500">{f.branch}</div>
                  </td>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                    {f.sandbox_passed === null ? (
                      <span className="text-slate-400">Pending</span>
                    ) : f.sandbox_passed ? (
                      <span className="font-medium text-emerald-600">Fix Verified</span>
                    ) : (
                      <span className="font-medium text-rose-600">Fix Failed</span>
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
                          className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-1 text-xs font-medium text-teal-700 hover:bg-teal-100"
                        >
                          PR #{f.pr_number} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <Link
                        to={`/failures/${f.id}`}
                        onClick={() => setSelectedJobId(f.id)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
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
