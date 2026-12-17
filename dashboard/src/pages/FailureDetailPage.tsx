import { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  RotateCw,
  Terminal,
} from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';
import { api } from '../services/api';

function formatTimelineTimestamp(iso: string): string {
  const normalized = /([zZ]|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function FailureDetailPage() {
  const { id } = useParams();
  const { failures, selectedId, setSelectedId, failure, setFailure, loading, error } =
    useInspectedFailure(id);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [copiedLogs, setCopiedLogs] = useState(false);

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

  const handleCopyLogs = async () => {
    if (!failure?.redacted_logs) return;
    await navigator.clipboard.writeText(failure.redacted_logs);
    setCopiedLogs(true);
    window.setTimeout(() => setCopiedLogs(false), 1800);
  };

  const canRetry =
    failure &&
    (failure.status === 'FAILED' ||
      failure.status === 'REJECTED' ||
      failure.status === 'AWAITING_APPROVAL');

  return (
    <div className="space-y-6">
      <InspectorHeader
        title="Failure Details & Logs"
        subtitle="Inspect workflow logs, secret redaction count, and step-by-step pipeline execution."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
        showPicker={!id}
      />

      {loading && !failure && (
        <div className="text-sm text-slate-500">Loading failure details...</div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {failure && (
        <>
          {failure.error_message && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <div>
                <div className="font-semibold">
                  {failure.patch_validation_json?.valid === false ? 'Patch rejected before sandbox testing' : 'Pipeline error'}
                </div>
                {failure.patch_validation_json?.valid === false && (
                  <p className="my-1 text-sm">Open Code Diff to inspect the proposed changes. Retrying generates a new patch.</p>
                )}
                <div className="mt-0.5 break-words text-xs text-rose-700">{failure.error_message}</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-600 shadow-sm">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Workflow: <strong className="text-slate-900">{failure.workflow_name}</strong>
              </span>
              <span>
                Run ID: <code className="text-slate-800">{failure.github_run_id}</code>
              </span>
              <span>
                Secrets Redacted:{' '}
                <strong className="text-emerald-600">{failure.secrets_redacted_count}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              {canRetry && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {retrying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {retrying ? 'Retrying...' : 'Retry Pipeline'}
                </button>
              )}
              {failure.html_url && (
                <a
                  href={failure.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  GitHub Run <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {retryError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
            >
              {retryError}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Terminal className="h-4 w-4 text-rose-600" aria-hidden="true" />
                Failure Logs (Secrets Redacted)
              </div>
              {failure.redacted_logs && (
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {copiedLogs ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </>
                  )}
                </button>
              )}
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
              {failure.redacted_logs || 'Logs not yet retrieved.'}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Clock className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              Execution Timeline
            </div>
            <div className="space-y-2">
              {failure.history.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{item.stage}</div>
                    <div className="mt-0.5 text-slate-600">{item.message}</div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 text-right shrink-0">
                    <span className="font-mono text-[11px] font-semibold text-indigo-600">
                      {item.to_status}
                    </span>
                    <time
                      dateTime={item.created_at}
                      className="font-mono text-[11px] tabular-nums text-slate-500"
                    >
                      {formatTimelineTimestamp(item.created_at)}
                    </time>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
