import { useEffect, useState } from 'react';
import { ExternalLink, GitPullRequest } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import type { FailureSummary } from '../types';

export function PullRequestsPage() {
  const [prs, setPrs] = useState<FailureSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listPullRequests()
      .then(setPrs)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load pull requests'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Generated Pull Requests</h1>
        <p className="mt-1 text-sm text-slate-400">
          Human-approved patches committed to repair branches with full diagnostic reports.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-400">Loading pull requests...</div>
      ) : prs.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No Pull Requests created yet. Approve a validated patch in the Human Approval page to create one.
        </div>
      ) : (
        <div className="space-y-3">
          {prs.map((pr) => (
            <div
              key={pr.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
            >
              <div className="flex items-start gap-3">
                <GitPullRequest className="mt-0.5 h-5 w-5 text-teal-400" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">
                      {pr.repository_name} #{pr.pr_number}
                    </span>
                    <StatusBadge status={pr.status} />
                    {pr.is_demo && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        DEMO PR
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    Workflow: {pr.workflow_name} · Branch: <code>{pr.branch}</code>
                  </div>
                </div>
              </div>
              {pr.pr_url && (
                <a
                  href={pr.pr_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600/50 bg-teal-950/40 px-3.5 py-2 text-xs font-semibold text-teal-300 hover:bg-teal-900/40"
                >
                  View PR <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
