import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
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

export function FailureHistoryPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const { failures, loading, error, reload } = useFailures(search, statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">CI/CD Failure History</h1>
          <p className="mt-1 text-sm text-slate-400">
            Search and filter all detected GitHub Actions workflow failures.
          </p>
        </div>
        <button
          onClick={reload}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm text-slate-200 hover:bg-slate-800"
        >
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            type="text"
            placeholder="Search by repository, branch, workflow, or commit..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-9 pr-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          <option value="">All Statuses</option>
          {STATUSES.filter(Boolean).map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        {loading ? (
          <div className="p-6 text-sm text-slate-400">Loading failure history...</div>
        ) : failures.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No matching failures found.</div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">ID</th>
                <th className="px-5 py-3">Repository</th>
                <th className="px-5 py-3">Workflow / Branch</th>
                <th className="px-5 py-3">Classification</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {failures.map((f) => (
                <tr key={f.id} className="hover:bg-slate-800/30">
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-400">#{f.id}</td>
                  <td className="px-5 py-3.5">
                    <div className="font-medium text-white">{f.repository_name}</div>
                    <div className="font-mono text-xs text-slate-500">{f.commit_sha.slice(0, 8)}</div>
                  </td>
                  <td className="px-5 py-3.5 text-slate-300">
                    <div>{f.workflow_name}</div>
                    <div className="text-xs text-slate-400">{f.branch}</div>
                  </td>
                  <td className="px-5 py-3.5 text-xs text-slate-300">
                    {f.diagnosis_category || 'Pending'}
                  </td>
                  <td className="px-5 py-3.5">
                    <StatusBadge status={f.status} />
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <Link
                      to={`/failures/${f.id}`}
                      className="text-xs font-semibold text-emerald-400 hover:underline"
                    >
                      Inspect →
                    </Link>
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
