import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, Loader2, XCircle } from 'lucide-react';
import { useSelectedJob } from '../context/SelectedJobContext';
import { useFailures } from '../hooks/useFailures';
import { api } from '../services/api';
import type { FailureSummary } from '../types';

export function ApprovalPage() {
  const { setSelectedJobId } = useSelectedJob();
  const { failures, loading, error: loadError, reload } = useFailures();

  const [targetJob, setTargetJob] = useState<FailureSummary | null>(null);
  const [confirmDecision, setConfirmDecision] = useState<'approve' | 'reject' | null>(null);
  const [reviewer, setReviewer] = useState('senior-engineer');
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);
  const [queuedApprovals, setQueuedApprovals] = useState<{ jobId: number; repo: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const pendingJobs = failures.filter(
    (f) => f.status === 'AWAITING_APPROVAL' && !dismissedIds.includes(f.id),
  );

  const backgroundPrJobs = [
    ...queuedApprovals.map((q) => {
      const live = failures.find((f) => f.id === q.jobId);
      return {
        jobId: q.jobId,
        repo: live?.repository_name || q.repo,
        status: live?.status || ('APPROVED' as const),
        prNumber: live?.pr_number ?? null,
        prUrl: live?.pr_url ?? null,
        errorMessage: live?.error_message ?? null,
      };
    }),
    ...failures
      .filter(
        (f) =>
          f.status === 'APPROVED' &&
          !queuedApprovals.some((q) => q.jobId === f.id),
      )
      .map((f) => ({
        jobId: f.id,
        repo: f.repository_name,
        status: f.status,
        prNumber: f.pr_number,
        prUrl: f.pr_url,
        errorMessage: f.error_message,
      })),
  ];

  useEffect(() => {
    if (!confirmDecision) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDecision(null);
        setTargetJob(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDecision]);

  const openConfirm = (job: FailureSummary, decision: 'approve' | 'reject') => {
    setTargetJob(job);
    setConfirmDecision(decision);
    setError(null);
  };

  const handleConfirm = () => {
    if (!targetJob || !confirmDecision) return;
    const job = targetJob;
    const decision = confirmDecision;
    const reviewerName = reviewer.trim() || 'senior-engineer';

    // Dismiss the confirmation dialog and pending row immediately so the user never waits.
    setConfirmDecision(null);
    setTargetJob(null);
    setError(null);
    setDismissedIds((prev) => (prev.includes(job.id) ? prev : [...prev, job.id]));
    if (decision === 'approve') {
      setQueuedApprovals((prev) => [
        { jobId: job.id, repo: job.repository_name },
        ...prev.filter((item) => item.jobId !== job.id),
      ]);
    }

    void (async () => {
      try {
        await api.submitApproval(job.id, {
          decision,
          reviewer: reviewerName,
          confirmed: true,
          auto_create_pr: decision === 'approve',
        });
        await reload();
        setDismissedIds((prev) => prev.filter((id) => id !== job.id));
      } catch (err) {
        setDismissedIds((prev) => prev.filter((id) => id !== job.id));
        setQueuedApprovals((prev) => prev.filter((item) => item.jobId !== job.id));
        setError(err instanceof Error ? err.message : 'Approval request failed');
        void reload();
      }
    })();
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Approval Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Jobs awaiting human approval before opening a GitHub Pull Request.
        </p>
      </div>

      {(error || loadError) && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error || loadError}
        </div>
      )}

      {backgroundPrJobs.map((item) =>
        item.status === 'PR_CREATED' ? (
          <div
            key={item.jobId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4"
          >
            <div className="text-sm text-teal-900">
              <strong>Approved Job #{item.jobId}</strong> ({item.repo}) — Pull Request{' '}
              {item.prNumber ? `#${item.prNumber} ` : ''}created.
            </div>
            {item.prUrl && (
              <a
                href={item.prUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 shadow-sm hover:bg-teal-100"
              >
                View PR <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        ) : item.status === 'FAILED' ? (
          <div
            key={item.jobId}
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
          >
            <strong>Job #{item.jobId}</strong> ({item.repo}) — PR creation failed:{' '}
            {item.errorMessage || 'Unknown error'}
          </div>
        ) : (
          <div
            key={item.jobId}
            className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" aria-hidden="true" />
            <span>
              <strong>Approved Job #{item.jobId}</strong> ({item.repo}) — creating Pull Request in background...
            </span>
          </div>
        ),
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading approval queue...</div>
        ) : pendingJobs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No jobs awaiting approval right now.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Job #</th>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-4 py-2.5">Patch Fix</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pendingJobs.map((job) => (
                <tr key={job.id} className="transition-colors hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                    #{job.id}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{job.repository_name}</div>
                    <div className="text-xs text-slate-500">
                      {job.workflow_name} · <code className="text-slate-600">{job.branch}</code>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                    {job.sandbox_passed ? (
                      <span className="font-medium text-emerald-600">Fix Verified</span>
                    ) : job.sandbox_passed === false ? (
                      <span className="font-medium text-rose-600">Fix Failed</span>
                    ) : (
                      <span className="text-slate-400">Pending</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        to={`/failures/${job.id}`}
                        onClick={() => setSelectedJobId(job.id)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Inspect
                      </Link>
                      <button
                        type="button"
                        onClick={() => openConfirm(job, 'reject')}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => openConfirm(job, 'approve')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Approve
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmDecision && targetJob && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h2 id="confirm-modal-title" className="text-lg font-bold text-slate-900">
              Confirm {confirmDecision === 'approve' ? 'Approval' : 'Rejection'} — Job #{targetJob.id}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {confirmDecision === 'approve' ? (
                <>
                  Approve patch for{' '}
                  <code className="font-semibold text-indigo-700">{targetJob.repository_name}</code>{' '}
                  and automatically open a GitHub Pull Request?
                </>
              ) : (
                <>
                  Reject patch for{' '}
                  <code className="font-semibold text-indigo-700">{targetJob.repository_name}</code>?
                </>
              )}
            </p>
            <div className="mt-4">
              <label htmlFor="modal-reviewer" className="mb-1 block text-xs font-medium text-slate-600">
                Reviewer
              </label>
              <input
                id="modal-reviewer"
                type="text"
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setConfirmDecision(null);
                  setTargetJob(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className={`rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm ${
                  confirmDecision === 'approve'
                    ? 'bg-indigo-600 hover:bg-indigo-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                Confirm {confirmDecision}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
