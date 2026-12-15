import { useEffect, useState } from 'react';
import { CheckCircle2, Container, Lock, XCircle } from 'lucide-react';
import { FailurePicker } from '../components/FailurePicker';
import { useFailureDetail, useFailures } from '../hooks/useFailures';

export function SandboxPage() {
  const { failures } = useFailures();
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedId && failures.length > 0) setSelectedId(failures[0].id);
  }, [failures, selectedId]);

  const { failure, loading } = useFailureDetail(selectedId ?? undefined);
  const sb = failure?.sandbox_result_json;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Sandbox Validation Results</h1>
        <p className="mt-1 text-sm text-slate-400">
          Isolated execution comparing baseline failing tests against the patched repository.
        </p>
      </div>

      <FailurePicker failures={failures} selectedId={selectedId} onSelect={setSelectedId} />

      {loading ? (
        <div className="text-sm text-slate-400">Loading sandbox results...</div>
      ) : !sb ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No sandbox validation results recorded yet.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Overall Validation</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-bold">
                {sb.passed ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    <span className="text-emerald-400">PASSED</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-5 w-5 text-rose-400" />
                    <span className="text-rose-400">FAILED</span>
                  </>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Baseline → Patched</div>
              <div className="mt-1 font-mono text-sm text-slate-200">
                exit {sb.baseline.exit_code} → exit {sb.patched.exit_code}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Execution Environment</div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-medium text-sky-300">
                <Container className="h-4 w-4" />
                {sb.execution_mode}
              </div>
            </div>
          </div>

          {sb.security_controls && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-slate-400">
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                Sandbox Isolation Controls
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                {Object.entries(sb.security_controls).map(([k, v]) => (
                  <span key={k} className="rounded border border-slate-800 bg-slate-950 px-2.5 py-1">
                    {k}: <strong className="text-emerald-400">{String(v)}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-2 text-xs font-semibold text-rose-400">
                Baseline Pytest Output (Exit {sb.baseline.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300 whitespace-pre-wrap">
                {sb.baseline.output}
              </pre>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-2 text-xs font-semibold text-emerald-400">
                Patched Pytest Output (Exit {sb.patched.exit_code})
              </div>
              <pre className="max-h-80 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300 whitespace-pre-wrap">
                {sb.patched.output}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
