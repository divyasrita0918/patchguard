import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ExternalLink, Loader2, X } from 'lucide-react';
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
  const [overrideChecks, setOverrideChecks] = useState(false);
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
    setOverrideChecks(false);
    setError(null);
  };

  const targetHasFailedGate = Boolean(
    targetJob && (targetJob.sandbox_passed === false || targetJob.security_passed === false),
  );

  const handleConfirm = () => {
    if (!targetJob || !confirmDecision) return;
    if (confirmDecision === 'approve' && targetHasFailedGate && !overrideChecks) return;
    const job = targetJob;
    const decision = confirmDecision;
    const reviewerName = reviewer.trim() || 'senior-engineer';
    const overrideFlag = decision === 'approve' && targetHasFailedGate && overrideChecks;

    // Close the dialog and remove the row immediately; PR creation runs in backend background.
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
          override_failed_checks: overrideFlag,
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
        <h1 className="text-2xl font-semibold text-ink sm:text-3xl">Approval Queue</h1>
        <p className="mt-1.5 max-w-[65ch] text-sm text-ink-muted">
          Review validated fixes before opening a Pull Request on GitHub.
        </p>
      </div>

      {(error || loadError) && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {error || loadError}
        </div>
      )}

      {backgroundPrJobs.map((item) =>
        item.status === 'PR_CREATED' ? (
          <div
            key={item.jobId}
            className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#C1DEC9] bg-[#EFF6F1] px-4 py-3"
          >
            <div className="text-sm text-[#166534]">
              <strong>Approved #{item.jobId}</strong> ({item.repo}) — Pull Request{' '}
              {item.prNumber ? `#${item.prNumber} ` : ''}opened.
            </div>
            {item.prUrl && (
              <a
                href={item.prUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded border border-[#A6D1B2] bg-surface px-3 py-1 text-xs font-semibold text-[#166534] hover:bg-canvas"
              >
                View PR <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        ) : item.status === 'FAILED' ? (
          <div
            key={item.jobId}
            role="alert"
            className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
          >
            <strong>#{item.jobId}</strong> ({item.repo}) — PR creation failed:{' '}
            {item.errorMessage || 'Unknown error'}
          </div>
        ) : (
          <div
            key={item.jobId}
            className="flex items-center gap-2.5 rounded border border-[#BFD0F5] bg-accent-tint px-4 py-3 text-sm text-accent"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>
              <strong>Approved #{item.jobId}</strong> ({item.repo}) — creating Pull Request in background...
            </span>
          </div>
        ),
      )}

      <div className="overflow-x-auto rounded border border-hairline bg-surface">
        {loading ? (
          <div className="p-6 text-sm text-ink-muted">Loading approval queue...</div>
        ) : pendingJobs.length === 0 ? (
          <div className="p-8 text-sm text-ink-muted">
            No validated patches waiting for review right now.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-hairline bg-recessed text-xs font-medium text-ink-muted">
              <tr>
                <th className="px-4 py-2.5">Job</th>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-4 py-2.5">Sandbox</th>
                <th className="px-4 py-2.5 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {pendingJobs.map((job) => (
                <tr key={job.id} className="transition-colors hover:bg-canvas">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-ink-muted whitespace-nowrap">
                    #{job.id}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-ink">{job.repository_name}</div>
                    <div className="text-xs text-ink-muted">
                      {job.workflow_name} · <code className="text-ink">{job.branch}</code>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                    {job.sandbox_passed ? (
                      <span className="font-medium text-[#166534]">Verified</span>
                    ) : job.sandbox_passed === false ? (
                      <span className="font-medium text-[#9F1239]">Failed</span>
                    ) : (
                      <span className="text-ink-subtle">Pending</span>
                    )}
                    {job.security_passed === false && (
                      <span className="ml-1.5 rounded border border-[#F4C7D0] bg-[#FDF2F4] px-1.5 py-0.5 text-[10px] font-medium text-[#9F1239]">
                        Security failed
                      </span>
                    )}
                    {job.health_before_pct != null && job.health_after_pct != null && (
                      <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                        {job.health_before_pct}% → {job.health_after_pct}%
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        to={`/failures/${job.id}`}
                        onClick={() => setSelectedJobId(job.id)}
                        className="rounded border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-ink transition hover:border-[#C8C2B4] hover:bg-recessed"
                      >
                        Inspect
                      </Link>
                      <button
                        type="button"
                        onClick={() => openConfirm(job, 'reject')}
                        className="inline-flex items-center gap-1 rounded border border-[#F4C7D0] bg-[#FDF2F4] px-2.5 py-1 text-xs font-semibold text-[#9F1239] transition hover:bg-[#FCE5EA] active:translate-y-px"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => openConfirm(job, 'approve')}
                        className="inline-flex items-center gap-1 rounded bg-accent px-3 py-1 text-xs font-semibold text-surface transition hover:bg-accent-hover active:translate-y-px"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
        >
          <div className="w-full max-w-md rounded border border-hairline bg-surface p-6">
            <h2 id="confirm-modal-title" className="font-display text-xl font-semibold text-ink">
              {confirmDecision === 'approve' ? 'Approve repair' : 'Reject repair'} — #{targetJob.id}
            </h2>
            <p className="mt-2 max-w-[55ch] text-sm leading-relaxed text-ink-muted">
              {confirmDecision === 'approve' ? (
                <>
                  Commit this validated patch for{' '}
                  <code className="font-medium text-ink">{targetJob.repository_name}</code> and open a
                  Pull Request in the background?
                </>
              ) : (
                <>
                  Reject the proposed patch for{' '}
                  <code className="font-medium text-ink">{targetJob.repository_name}</code> without
                  opening a Pull Request?
                </>
              )}
            </p>
            <div className="mt-4">
              <label
                htmlFor="modal-reviewer"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Reviewer handle
              </label>
              <input
                id="modal-reviewer"
                type="text"
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
                className="w-full rounded border border-hairline bg-canvas px-3 py-1.5 text-sm text-ink focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>
            {confirmDecision === 'approve' && targetHasFailedGate && (
              <div className="mt-4 rounded border border-[#F4C7D0] bg-[#FDF2F4] p-3 text-xs text-[#9F1239]">
                <p className="font-semibold">Validation gate failed</p>
                <p className="mt-1">
                  {targetJob.sandbox_passed === false && 'Sandbox tests failed. '}
                  {targetJob.security_passed === false && 'Security scan failed. '}
                </p>
                <label className="mt-2 flex items-start gap-2 font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={overrideChecks}
                    onChange={(e) => setOverrideChecks(e.target.checked)}
                    className="mt-0.5 rounded border-hairline"
                  />
                  <span>I acknowledge the failed checks and explicitly override the gate.</span>
                </label>
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmDecision(null);
                  setTargetJob(null);
                }}
                className="rounded border border-hairline bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-recessed"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirmDecision === 'approve' && targetHasFailedGate && !overrideChecks}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold text-surface transition active:translate-y-px disabled:opacity-45 ${
                  confirmDecision === 'approve'
                    ? 'bg-accent hover:bg-accent-hover'
                    : 'bg-[#9F1239] hover:bg-[#881337]'
                }`}
              >
                {confirmDecision === 'approve' ? 'Confirm & create PR' : 'Confirm rejection'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
