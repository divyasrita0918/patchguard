import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';

export function SecurityScanPage() {
  const { failures, selectedId, setSelectedId, failure, loading } = useInspectedFailure();
  const sec = failure?.security_scan_json;

  return (
    <div className="space-y-6">
      <InspectorHeader
        title="Security Scan Results"
        subtitle="pip-audit vulnerability scan, static patch security rules, and log secret redaction."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-slate-500">Loading security scan results...</div>
      ) : !sec ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No security scan results available yet.
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-3.5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            {sec.passed ? (
              <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <XCircle className="h-7 w-7 shrink-0 text-rose-600" aria-hidden="true" />
            )}
            <div>
              <div className="text-lg font-bold text-slate-900">
                Security Gate: {sec.passed ? 'PASSED' : 'ATTENTION REQUIRED'}
              </div>
              <div className="text-xs text-slate-600">
                {sec.dependency_audit.summary} · {sec.secrets_redacted_from_logs} secret(s) redacted
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {sec.checks.map((chk, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-center gap-3">
                  <ShieldAlert
                    className={`h-5 w-5 shrink-0 ${
                      chk.status === 'PASSED' ? 'text-indigo-600' : 'text-rose-600'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{chk.name}</div>
                    <div className="text-xs text-slate-600">{chk.details}</div>
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    chk.status === 'PASSED'
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                  }`}
                >
                  {chk.status}
                </span>
              </div>
            ))}
          </div>

          {sec.dependency_audit.vulnerabilities.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-5">
              <div className="mb-3 text-sm font-semibold text-rose-800">
                Detected Vulnerabilities ({sec.dependency_audit.vulnerability_count})
              </div>
              <div className="space-y-2 text-xs">
                {sec.dependency_audit.vulnerabilities.map((v, i) => (
                  <div key={i} className="rounded-lg border border-rose-200 bg-white p-3">
                    <strong className="text-slate-900">{v.package}</strong> ({v.version}) —{' '}
                    <span className="font-semibold text-rose-700">{v.id}</span>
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
