import { useState } from 'react';
import { CheckCircle2, Container, Loader2, Lock, RotateCw, XCircle } from 'lucide-react';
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
        subtitle="Baseline vs. patched test execution inside an isolated non-root environment."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {retryError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {retryError}
        </div>
      )}

      {loading && !failure ? (
        <div className="text-sm text-slate-500">Loading sandbox results...</div>
      ) : !sb ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No sandbox validation results recorded yet.
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Validation Result
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-lg font-bold">
                  {sb.passed ? (
                    <>
                      <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                      <span className="text-emerald-700">PASSED</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="h-5 w-5 text-rose-600" aria-hidden="true" />
                      <span className="text-rose-700">FAILED</span>
                    </>
                  )}
                </div>
              </div>
              {!sb.passed && canRetry && (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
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

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Exit Code Delta
              </div>
              <div className="mt-1.5 font-mono text-sm font-semibold text-slate-800">
                <span className="text-rose-600">exit {sb.baseline.exit_code}</span> →{' '}
                <span className={sb.patched.exit_code === 0 ? 'text-emerald-600' : 'text-rose-600'}>
                  exit {sb.patched.exit_code}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Environment
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 font-mono text-xs font-semibold text-indigo-700">
                <Container className="h-4 w-4" aria-hidden="true" />
                {sb.execution_mode}
              </div>
            </div>
          </div>

          {sb.security_controls && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Lock className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                Isolation Controls
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-slate-700">
                {Object.entries(sb.security_controls).map(([k, v]) => (
                  <span
                    key={k}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px]"
                  >
                    {k}: <strong className="text-indigo-700">{String(v)}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2 text-xs font-semibold text-rose-600">
                Baseline Run (Exit {sb.baseline.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 whitespace-pre-wrap">
                {sb.baseline.output}
              </pre>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-2 text-xs font-semibold text-emerald-700">
                Patched Run (Exit {sb.patched.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 whitespace-pre-wrap">
                {sb.patched.output}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
