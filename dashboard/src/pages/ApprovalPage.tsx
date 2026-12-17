import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, XCircle } from 'lucide-react';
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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPr, setCreatedPr] = useState<{
    jobId: number;
    repo: string;
    prNumber: number | null;
    prUrl: string | null;
  } | null>(null);

  const pendingJobs = failures.filter((f) => f.status === 'AWAITING_APPROVAL');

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

  const handleConfirm = async () => {
    if (!targetJob || !confirmDecision) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.submitApproval(targetJob.id, {
        decision: confirmDecision,
        reviewer: reviewer.trim() || 'senior-engineer',
        confirmed: true,
      });

      if (confirmDecision === 'approve') {
        const prResult = await api.createPullRequest(targetJob.id);
        setCreatedPr({
          jobId: targetJob.id,
          repo: targetJob.repository_name,
          prNumber: prResult.pr_number,
          prUrl: prResult.pr_url,
        });
      }

      setConfirmDecision(null);
      setTargetJob(null);
      await reload();
    } catch (err) {
      setConfirmDecision(null);
      setTargetJob(null);
      setError(err instanceof Error ? err.message : 'Approval request failed');
      await reload();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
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

      {createdPr && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4">
          <div className="text-sm text-teal-900">
            <strong>Approved Job #{createdPr.jobId}</strong> ({createdPr.repo}) — Pull Request{' '}
            {createdPr.prNumber ? `#${createdPr.prNumber} ` : ''}created.
          </div>
          {createdPr.prUrl && (
            <a
              href={createdPr.prUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 shadow-sm hover:bg-teal-100"
            >
              View PR <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading approval queue...</div>
        ) : pendingJobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No jobs awaiting approval right now.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Job #</th>
                <th className="px-5 py-3">Repository</th>
                <th className="px-5 py-3">Patch Fix</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pendingJobs.map((job) => (
                <tr key={job.id} className="transition-colors hover:bg-slate-50">
                  <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-700">
                    #{job.id}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-medium text-slate-900">{job.repository_name}</div>
                    <div className="text-xs text-slate-500">
                      {job.workflow_name} · <code className="text-slate-600">{job.branch}</code>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-xs">
                    {job.sandbox_passed ? (
                      <span className="font-medium text-emerald-600">Fix Verified</span>
                    ) : job.sandbox_passed === false ? (
                      <span className="font-medium text-rose-600">Fix Failed</span>
                    ) : (
                      <span className="text-slate-400">Pending</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-2">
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
                disabled={submitting}
                onClick={handleConfirm}
                className={`rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm disabled:opacity-50 ${
                  confirmDecision === 'approve'
                    ? 'bg-indigo-600 hover:bg-indigo-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                {submitting
                  ? confirmDecision === 'approve'
                    ? 'Approving & Creating PR...'
                    : 'Rejecting...'
                  : `Confirm ${confirmDecision}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
