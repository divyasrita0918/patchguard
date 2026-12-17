import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, GitPullRequest, Loader2 } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useSelectedJob } from '../context/SelectedJobContext';
import { useFailures } from '../hooks/useFailures';
import { api } from '../services/api';
import type { FailureSummary } from '../types';

export function PullRequestsPage() {
  const { setSelectedJobId } = useSelectedJob();
  const { failures } = useFailures();
  const [prs, setPrs] = useState<FailureSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const creatingPrs = failures.filter((f) => f.status === 'APPROVED');
  const createdPrCount = failures.filter((f) => f.status === 'PR_CREATED').length;

  useEffect(() => {
    api
      .listPullRequests()
      .then(setPrs)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load pull requests'))
      .finally(() => setLoading(false));
  }, [createdPrCount, creatingPrs.length]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Generated Pull Requests
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Human-approved patches committed to repair branches with full diagnostic reports.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {creatingPrs.map((job) => (
        <div
          key={job.id}
          className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" aria-hidden="true" />
          <span>
            <strong>Job #{job.id}</strong> ({job.repository_name}) — creating Pull Request in background...
          </span>
        </div>
      ))}

      {loading ? (
        <div className="text-sm text-slate-500">Loading pull requests...</div>
      ) : prs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No Pull Requests created yet. Approve a validated patch in Human Approval to create one.
        </div>
      ) : (
        <div className="space-y-3">
          {prs.map((pr) => (
            <div
              key={pr.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
            >
              <div className="flex items-start gap-3">
                <GitPullRequest className="mt-0.5 h-5 w-5 shrink-0 text-teal-600" aria-hidden="true" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {pr.repository_name} #{pr.pr_number}
                    </span>
                    <StatusBadge status={pr.status} />
                    {pr.is_demo && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        DEMO PR
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Job #{pr.id} · {pr.workflow_name} · Branch{' '}
                    <code className="text-slate-700">{pr.branch}</code>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <Link
                  to={`/failures/${pr.id}`}
                  onClick={() => setSelectedJobId(pr.id)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Inspect Job
                </Link>
                {pr.pr_url && (
                  <a
                    href={pr.pr_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100"
                  >
                    View PR <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
