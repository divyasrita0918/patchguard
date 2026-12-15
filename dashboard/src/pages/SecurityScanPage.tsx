import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { FailurePicker } from '../components/FailurePicker';
import { useFailureDetail, useFailures } from '../hooks/useFailures';

export function SecurityScanPage() {
  const { failures } = useFailures();
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedId && failures.length > 0) setSelectedId(failures[0].id);
  }, [failures, selectedId]);

  const { failure, loading } = useFailureDetail(selectedId ?? undefined);
  const sec = failure?.security_scan_json;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Security Scan Results</h1>
        <p className="mt-1 text-sm text-slate-400">
          pip-audit dependency vulnerability scan, static patch security analysis, and secret redaction.
        </p>
      </div>

      <FailurePicker failures={failures} selectedId={selectedId} onSelect={setSelectedId} />

      {loading ? (
        <div className="text-sm text-slate-400">Loading security scan results...</div>
      ) : !sec ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No security scan results available yet.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            {sec.passed ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-400" />
            ) : (
              <XCircle className="h-7 w-7 text-rose-400" />
            )}
            <div>
              <div className="text-lg font-bold text-white">
                Security Gate: {sec.passed ? 'PASSED' : 'ATTENTION REQUIRED'}
              </div>
              <div className="text-xs text-slate-400">
                {sec.dependency_audit.summary} · {sec.secrets_redacted_from_logs} secret(s) redacted
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {sec.checks.map((chk, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <div className="flex items-center gap-3">
                  <ShieldAlert
                    className={`h-5 w-5 ${chk.status === 'PASSED' ? 'text-emerald-400' : 'text-rose-400'}`}
                  />
                  <div>
                    <div className="font-semibold text-white">{chk.name}</div>
                    <div className="text-xs text-slate-400">{chk.details}</div>
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    chk.status === 'PASSED'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {chk.status}
                </span>
              </div>
            ))}
          </div>

          {sec.dependency_audit.vulnerabilities.length > 0 && (
            <div className="rounded-xl border border-rose-800/50 bg-rose-950/20 p-5">
              <div className="mb-3 text-sm font-semibold text-rose-300">
                Detected Vulnerabilities ({sec.dependency_audit.vulnerability_count})
              </div>
              <div className="space-y-2 text-xs">
                {sec.dependency_audit.vulnerabilities.map((v, i) => (
                  <div key={i} className="rounded border border-rose-900/40 bg-slate-950 p-3">
                    <strong className="text-white">{v.package}</strong> ({v.version}) —{' '}
                    <span className="text-rose-300">{v.id}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
