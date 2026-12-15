import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, GitPullRequest, ShieldCheck, XCircle } from 'lucide-react';
import { FailurePicker } from '../components/FailurePicker';
import { StatusBadge } from '../components/StatusBadge';
import { useFailureDetail, useFailures } from '../hooks/useFailures';
import { api } from '../services/api';

export function ApprovalPage() {
  const navigate = useNavigate();
  const { failures, reload: reloadList } = useFailures();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [reviewer, setReviewer] = useState('senior-engineer');
  const [comment, setComment] = useState('');
  const [confirmDialog, setConfirmDialog] = useState<'approve' | 'reject' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && failures.length > 0) {
      const awaiting = failures.find((f) => f.status === 'AWAITING_APPROVAL');
      setSelectedId((awaiting || failures[0]).id);
    }
  }, [failures, selectedId]);

  const { failure, setFailure, loading } = useFailureDetail(selectedId ?? undefined);

  const submitDecision = async (decision: 'approve' | 'reject') => {
    if (!failure) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await api.submitApproval(failure.id, {
        decision,
        reviewer: reviewer.trim() || 'human-reviewer',
        comment: comment.trim() || undefined,
        confirmed: true,
      });
      setFailure(updated);
      setConfirmDialog(null);
      await reloadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval request failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePR = async () => {
    if (!failure) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await api.createPullRequest(failure.id);
      setFailure(updated);
      await reloadList();
      navigate('/pull-requests');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Pull Request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Human Approval Gate</h1>
        <p className="mt-1 text-sm text-slate-400">
          Explicit human confirmation is required before any repair branch or Pull Request is created.
        </p>
      </div>

      <FailurePicker failures={failures} selectedId={selectedId} onSelect={setSelectedId} />

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-400">Loading approval details...</div>
      ) : !failure ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No failure selected.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-base font-semibold text-white">
                  {failure.repository_name} — Job #{failure.id}
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Sandbox Passed:{' '}
                  <strong className={failure.sandbox_passed ? 'text-emerald-400' : 'text-rose-400'}>
                    {String(failure.sandbox_passed)}
                  </strong>{' '}
                  · Security Passed:{' '}
                  <strong className={failure.security_passed ? 'text-emerald-400' : 'text-rose-400'}>
                    {String(failure.security_passed)}
                  </strong>
                </div>
              </div>
              <StatusBadge status={failure.status} />
            </div>

            {failure.patch_diff && (
              <pre className="mt-4 max-h-64 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-300">
                {failure.patch_diff}
              </pre>
            )}
          </div>

          {failure.status === 'AWAITING_APPROVAL' && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Submit Review Decision
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Reviewer Name</label>
                  <input
                    type="text"
                    value={reviewer}
                    onChange={(e) => setReviewer(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Review Comment (optional)</label>
                  <input
                    type="text"
                    placeholder="Verified sandbox test pass and minimal diff"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => setConfirmDialog('approve')}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Approve Patch
                </button>
                <button
                  onClick={() => setConfirmDialog('reject')}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
                >
                  <XCircle className="h-4 w-4" />
                  Reject Patch
                </button>
              </div>
            </div>
          )}

          {failure.status === 'APPROVED' && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-700/50 bg-emerald-950/30 p-5">
              <div>
                <div className="font-semibold text-emerald-300">
                  Approved by {failure.approved_by}
                </div>
                <div className="text-xs text-slate-300">
                  Ready to create repair branch and open GitHub Pull Request (auto-merge is disabled).
                </div>
              </div>
              <button
                onClick={handleCreatePR}
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <GitPullRequest className="h-4 w-4" />
                {submitting ? 'Creating Pull Request...' : 'Create GitHub Pull Request'}
              </button>
            </div>
          )}

          {confirmDialog && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
              <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
                <h3 className="text-lg font-bold text-white">
                  Confirm {confirmDialog === 'approve' ? 'Patch Approval' : 'Patch Rejection'}
                </h3>
                <p className="mt-2 text-sm text-slate-300">
                  Are you sure you want to <strong>{confirmDialog}</strong> the proposed patch for{' '}
                  <code className="text-emerald-300">{failure.repository_name}</code> (#{failure.id})?
                </p>
                <div className="mt-5 flex justify-end gap-3">
                  <button
                    onClick={() => setConfirmDialog(null)}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    disabled={submitting}
                    onClick={() => submitDecision(confirmDialog)}
                    className={`rounded-lg px-4 py-2 text-sm font-semibold text-white ${
                      confirmDialog === 'approve'
                        ? 'bg-emerald-600 hover:bg-emerald-500'
                        : 'bg-rose-600 hover:bg-rose-500'
                    }`}
                  >
                    {submitting ? 'Submitting...' : `Confirm ${confirmDialog}`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
