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
        subtitle="Redacted CI logs, secret hygiene count, and execution history for the selected run."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
        showPicker={!id}
      />

      {loading && !failure && (
        <div className="text-sm text-ink-muted">Loading failure details...</div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {error}
        </div>
      )}

      {failure && (
        <>
          {failure.error_message && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3.5 text-sm text-[#9F1239]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-semibold">
                  {failure.patch_validation_json?.valid === false
                    ? 'Patch rejected before sandbox testing'
                    : 'Pipeline error'}
                </div>
                {failure.patch_validation_json?.valid === false && (
                  <p className="mt-0.5 max-w-[65ch] text-xs">
                    Inspect Code Diff to review why validation failed, or retry to generate a fresh patch.
                  </p>
                )}
                <div className="mt-1 break-words font-mono text-xs">{failure.error_message}</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-hairline bg-surface px-4 py-3 text-xs text-ink-muted">
            <div className="flex flex-wrap items-center gap-5">
              <span>
                Workflow: <strong className="text-ink">{failure.workflow_name}</strong>
              </span>
              <span>
                Run ID: <code className="text-ink">{failure.github_run_id}</code>
              </span>
              <span>
                Secrets redacted:{' '}
                <strong className="font-mono text-[#166534]">{failure.secrets_redacted_count}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              {canRetry && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent-tint px-3 py-1 text-xs font-semibold text-accent transition hover:bg-accent hover:text-surface active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {retrying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {retrying ? 'Retrying...' : 'Retry pipeline'}
                </button>
              )}
              {failure.html_url && (
                <a
                  href={failure.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded border border-hairline bg-canvas px-3 py-1 text-xs font-medium text-ink hover:border-[#C8C2B4] hover:bg-recessed"
                >
                  GitHub Run <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {retryError && (
            <div
              role="alert"
              className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
            >
              {retryError}
            </div>
          )}

          {/* Asymmetric 8/4 split: Logs main pane + Execution Timeline rail */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <section className="lg:col-span-7">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
                  <Terminal className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
                  Failure logs (secrets redacted)
                </div>
                {failure.redacted_logs && (
                  <button
                    type="button"
                    onClick={handleCopyLogs}
                    className="inline-flex items-center gap-1.5 rounded border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-recessed"
                  >
                    {copiedLogs ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#166534]" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </button>
                )}
              </div>
              <pre className="max-h-[30rem] overflow-auto whitespace-pre-wrap rounded border border-hairline bg-surface p-4 font-mono text-xs leading-relaxed text-ink">
                {failure.redacted_logs || 'Logs not yet retrieved.'}
              </pre>
            </section>

            <aside className="lg:col-span-5 lg:border-l lg:border-hairline lg:pl-7">
              <div className="mb-3 flex items-center gap-2 text-xs font-medium text-ink-muted">
                <Clock className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
                Execution timeline
              </div>
              <div className="divide-y divide-hairline border-t border-hairline">
                {failure.history.map((item) => (
                  <div key={item.id} className="py-2.5 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono font-semibold text-ink">{item.stage}</span>
                      <span className="font-mono text-[10px] font-semibold uppercase text-accent">
                        {item.to_status}
                      </span>
                    </div>
                    <p className="mt-1 max-w-[60ch] leading-relaxed text-ink-muted">
                      {item.message}
                    </p>
                    <time
                      dateTime={item.created_at}
                      className="mt-1 block font-mono text-[11px] tabular-nums text-ink-subtle"
                    >
                      {formatTimelineTimestamp(item.created_at)}
                    </time>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
