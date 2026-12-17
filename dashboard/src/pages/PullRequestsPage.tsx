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
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink sm:text-3xl">Pull Requests</h1>
        <p className="mt-1.5 max-w-[65ch] text-sm text-ink-muted">
          Human-approved patches committed to repair branches. Auto-merge remains disabled.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {error}
        </div>
      )}

      {creatingPrs.map((job) => (
        <div
          key={job.id}
          className="flex items-center gap-2.5 rounded border border-[#BFD0F5] bg-accent-tint px-4 py-3 text-sm text-accent"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>
            <strong>Job #{job.id}</strong> ({job.repository_name}) — creating Pull Request in background...
          </span>
        </div>
      ))}

      {loading ? (
        <div className="text-sm text-ink-muted">Loading pull requests...</div>
      ) : prs.length === 0 ? (
        <div className="border-t border-hairline py-8 text-sm text-ink-muted">
          No Pull Requests opened yet. Approve a validated patch in{' '}
          <Link to="/approval" className="font-medium text-accent underline underline-offset-2">
            Approval Queue
          </Link>{' '}
          to open one.
        </div>
      ) : (
        <div className="divide-y divide-hairline rounded border border-hairline bg-surface">
          {prs.map((pr) => (
            <div
              key={pr.id}
              className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-canvas"
            >
              <div className="flex items-start gap-3">
                <GitPullRequest className="mt-0.5 h-4 w-4 shrink-0 text-[#166534]" aria-hidden="true" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">
                      {pr.repository_name} #{pr.pr_number}
                    </span>
                    <StatusBadge status={pr.status} />
                    {pr.is_demo && (
                      <span className="rounded border border-hairline bg-recessed px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        DEMO
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-muted">
                    Job #{pr.id} · {pr.workflow_name} · branch{' '}
                    <code className="text-ink">{pr.branch}</code>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Link
                  to={`/failures/${pr.id}`}
                  onClick={() => setSelectedJobId(pr.id)}
                  className="rounded border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:border-[#C8C2B4] hover:bg-recessed"
                >
                  Inspect job
                </Link>
                {pr.pr_url && (
                  <a
                    href={pr.pr_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded border border-[#C1DEC9] bg-[#EFF6F1] px-3 py-1 text-xs font-semibold text-[#166534] hover:bg-[#E1F0E5]"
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
