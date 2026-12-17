import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Clock, ExternalLink, Loader2, RotateCw, Terminal } from 'lucide-react';
import { FailurePicker } from '../components/FailurePicker';
import { StatusBadge } from '../components/StatusBadge';
import { useFailureDetail, useFailures } from '../hooks/useFailures';
import { api } from '../services/api';

export function FailureDetailPage() {
  const { id } = useParams();
  const { failures } = useFailures();
  const [selectedId, setSelectedId] = useState<number | null>(id ? Number(id) : null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  useEffect(() => {
    if (id) setSelectedId(Number(id));
    else if (!selectedId && failures.length > 0) setSelectedId(failures[0].id);
  }, [id, failures, selectedId]);

  const { failure, setFailure, loading, error } = useFailureDetail(selectedId ?? undefined);

  const handleRetry = async () => {
    if (!failure) return;
    setRetrying(true);
    setRetryError(null);
    try {
      setFailure(await api.retryFailure(failure.id));
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Failed to retry pipeline');
    } finally {
      setRetrying(false);
    }
  };

  const canRetry = failure && (
    failure.status === 'FAILED' ||
    failure.status === 'REJECTED' ||
    failure.sandbox_passed === false
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Individual Failure Details</h1>
        <p className="mt-1 text-sm text-slate-400">
          Repository metadata, redacted workflow logs, and pipeline execution timeline.
        </p>
      </div>

      {!id && (
        <FailurePicker failures={failures} selectedId={selectedId} onSelect={setSelectedId} />
      )}

      {loading && <div className="text-sm text-slate-400">Loading failure details...</div>}
      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {failure && (
        <>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl font-bold text-white">{failure.repository_name}</h2>
                  <StatusBadge status={failure.status} />
                  {failure.is_demo && (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">
                      DEMO RUN
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-400">
                  <span>Workflow: <strong className="text-slate-200">{failure.workflow_name}</strong></span>
                  <span>Branch: <code className="text-slate-200">{failure.branch}</code></span>
                  <span>Commit: <code className="text-slate-200">{failure.commit_sha.slice(0, 10)}</code></span>
                  <span>Secrets Redacted: <strong className="text-emerald-400">{failure.secrets_redacted_count}</strong></span>
                </div>
              </div>
              {failure.html_url && (
                <a
                  href={failure.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  GitHub Run <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/diagnosis" className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-700">
                View AI Diagnosis
              </Link>
              <Link to="/patches" className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-slate-700">
                View Proposed Patch
              </Link>
              <Link to="/sandbox" className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-slate-700">
                View Sandbox Results
              </Link>
              <Link to="/approval" className="rounded-md bg-emerald-600/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-600/30">
                Review &amp; Approve
              </Link>
              {canRetry && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-600/20 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-600/30 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" />}
                  {retrying ? 'Retrying Pipeline...' : 'Retry Pipeline'}
                </button>
              )}
            </div>
            {retryError && (
              <div className="mt-3 rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
                {retryError}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <Terminal className="h-4 w-4 text-rose-400" />
              Original Failure Logs (Secrets Redacted)
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-300 whitespace-pre-wrap">
              {failure.redacted_logs || 'Logs not yet retrieved.'}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
              <Clock className="h-4 w-4 text-sky-400" />
              Execution Timeline
            </div>
            <div className="space-y-3">
              {failure.history.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-200">{item.stage}</div>
                    <div className="mt-0.5 text-slate-400">{item.message}</div>
                  </div>
                  <span className="font-mono text-emerald-400">{item.to_status}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
