import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Container, Loader2, Lock, RotateCw, XCircle } from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';
import { api } from '../services/api';

export function SandboxPage() {
  const { failures, selectedId, setSelectedId, reloadList, failure, setFailure, loading } =
    useInspectedFailure();
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const sb = failure?.sandbox_result_json;

  const canRetry =
    failure &&
    (failure.status === 'FAILED' ||
      failure.status === 'REJECTED' ||
      failure.status === 'AWAITING_APPROVAL');

  const handleRetry = async () => {
    if (!failure) return;
    setRetrying(true);
    setRetryError(null);
    try {
      setFailure(await api.retryFailure(failure.id));
      await reloadList();
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Failed to retry pipeline');
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="space-y-6">
      <InspectorHeader
        title="Sandbox Validation"
        subtitle="Baseline vs. patched pytest execution inside an isolated workspace."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {retryError && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {retryError}
        </div>
      )}

      {failure && ['RECEIVED', 'ANALYZING', 'PATCHING', 'VALIDATING'].includes(failure.status) && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded border border-[#BFD0F5] bg-accent-tint px-4 py-3 text-xs font-medium text-accent"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>
            Pipeline is currently <strong>{failure.status}</strong> —{' '}
            {sb && !sb.passed
              ? 'initial patch failed; running self-healing sandbox retry automatically...'
              : 'sandbox results will update automatically when complete.'}
          </span>
        </div>
      )}

      {loading && !failure ? (
        <div className="text-sm text-ink-muted">Loading sandbox results...</div>
      ) : !sb ? (
        <div className="border-t border-hairline py-8 text-sm text-ink-muted">
          No sandbox validation results recorded yet.
        </div>
      ) : (
        <div className="space-y-6">
          {sb.execution_mode !== 'docker_sandbox' && (
            <div
              role="status"
              className="flex items-start gap-2.5 border-l-2 border-[#B45309] bg-[#FEF7EC] px-4 py-3 text-xs text-[#92400E]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <strong>Host subprocess fallback active:</strong>{' '}
                {sb.fallback_reason || 'Docker sandbox unavailable.'} Set{' '}
                <code>REQUIRE_DOCKER_SANDBOX=true</code> to block uncontainerized test runs.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 divide-y divide-hairline border-y border-hairline md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="flex items-center justify-between px-4 py-3.5">
              <div>
                <div className="text-xs font-medium text-ink-subtle">Test verdict</div>
                <div className="mt-1 flex items-center gap-2 font-mono text-base font-semibold">
                  {sb.passed ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-[#166534]" aria-hidden="true" />
                      <span className="text-[#166534]">PASSED</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="h-4 w-4 text-[#9F1239]" aria-hidden="true" />
                      <span className="text-[#9F1239]">FAILED</span>
                    </>
                  )}
                </div>
              </div>
              {!sb.passed && canRetry && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent-tint px-2.5 py-1 text-xs font-semibold text-accent hover:bg-accent hover:text-surface disabled:opacity-50"
                >
                  {retrying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCw className="h-3.5 w-3.5" />
                  )}
                  Retry
                </button>
              )}
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs font-medium text-ink-subtle">Exit code delta</div>
              <div className="mt-1 font-mono text-sm font-semibold text-ink">
                <span className="text-[#9F1239]">exit {sb.baseline.exit_code}</span> →{' '}
                <span className={sb.patched.exit_code === 0 ? 'text-[#166534]' : 'text-[#9F1239]'}>
                  exit {sb.patched.exit_code}
                </span>
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs font-medium text-ink-subtle">Environment</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-medium text-ink">
                <Container className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                {sb.execution_mode}
              </div>
            </div>
          </div>

          {sb.health_comparison && (
            <div className="rounded border border-hairline bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-ink-subtle">
                  Test health (before vs. after patch)
                </div>
                <div className="font-mono text-xs font-semibold tabular-nums">
                  <span className="text-[#9F1239]">
                    {sb.health_comparison.before_collection_error
                      ? 'Collection error'
                      : `${sb.health_comparison.before_pct}% (${sb.health_comparison.before_passed}/${sb.health_comparison.before_total})`}
                  </span>{' '}
                  <span className="text-ink-subtle">→</span>{' '}
                  <span
                    className={
                      sb.health_comparison.after_pct === 100
                        ? 'text-[#166534]'
                        : 'text-[#9F1239]'
                    }
                  >
                    {sb.health_comparison.after_collection_error
                      ? 'Collection error'
                      : `${sb.health_comparison.after_pct}% (${sb.health_comparison.after_passed}/${sb.health_comparison.after_total})`}
                  </span>
                  {sb.health_comparison.delta_pct !== 0 && (
                    <span
                      className={`ml-2 rounded border px-1.5 py-0.5 text-[11px] ${
                        sb.health_comparison.delta_pct > 0
                          ? 'border-[#C1DEC9] bg-[#EFF6F1] text-[#166534]'
                          : 'border-[#F4C7D0] bg-[#FDF2F4] text-[#9F1239]'
                      }`}
                    >
                      {sb.health_comparison.delta_pct > 0 ? '+' : ''}
                      {sb.health_comparison.delta_pct}%
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex justify-between font-mono text-[11px] text-ink-muted">
                    <span>Before</span>
                    <span>{sb.health_comparison.before_pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-recessed">
                    <div
                      className="h-full bg-[#9F1239] transition-all duration-150"
                      style={{
                        width: `${Math.min(100, Math.max(0, sb.health_comparison.before_pct))}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex justify-between font-mono text-[11px] text-ink-muted">
                    <span>After</span>
                    <span>{sb.health_comparison.after_pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-recessed">
                    <div
                      className="h-full bg-[#166534] transition-all duration-150"
                      style={{
                        width: `${Math.min(100, Math.max(0, sb.health_comparison.after_pct))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {sb.security_controls && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-subtle">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Isolation:
              </span>
              {Object.entries(sb.security_controls).map(([k, v]) => (
                <span
                  key={k}
                  className="rounded border border-hairline bg-surface px-2 py-0.5 font-mono text-[11px] text-ink-muted"
                >
                  {k}=<strong className="text-ink">{String(v)}</strong>
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#9F1239]">
                Baseline run (exit {sb.baseline.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded border border-[#F4C7D0] bg-surface p-3.5 font-mono text-xs leading-relaxed text-ink">
                {sb.baseline.output}
              </pre>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#166534]">
                Patched run (exit {sb.patched.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded border border-[#C1DEC9] bg-surface p-3.5 font-mono text-xs leading-relaxed text-ink">
                {sb.patched.output}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
