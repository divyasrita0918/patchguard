import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';

export function SecurityScanPage() {
  const { failures, selectedId, setSelectedId, failure, loading } = useInspectedFailure();
  const sec = failure?.security_scan_json;

  return (
    <div className="max-w-4xl space-y-6">
      <InspectorHeader
        title="Security Scan"
        subtitle="Static patch checks, pip-audit vulnerability lookup, and secret redaction."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-ink-muted">Loading security scan results...</div>
      ) : !sec ? (
        <div className="border-t border-hairline py-8 text-sm text-ink-muted">
          No security scan results available yet.
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-3 border-y border-hairline py-4">
            {sec.passed ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#166534]" aria-hidden="true" />
            ) : (
              <XCircle className="h-5 w-5 shrink-0 text-[#9F1239]" aria-hidden="true" />
            )}
            <div>
              <div className="text-sm font-semibold text-ink">
                Security gate: {sec.passed ? 'Passed' : 'Attention required'}
              </div>
              <div className="mt-0.5 text-xs text-ink-muted">
                {sec.dependency_audit.summary} · {sec.secrets_redacted_from_logs} secret(s) redacted
              </div>
            </div>
          </div>

          <div className="divide-y divide-hairline rounded border border-hairline bg-surface">
            {sec.checks.map((chk, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="flex items-start gap-3">
                  <ShieldAlert
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      chk.status === 'PASSED' ? 'text-ink-muted' : 'text-[#9F1239]'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-sm font-medium text-ink">{chk.name}</div>
                    <div className="mt-0.5 max-w-[60ch] text-xs text-ink-muted">{chk.details}</div>
                  </div>
                </div>
                <span
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    chk.status === 'PASSED'
                      ? 'border-[#C1DEC9] bg-[#EFF6F1] text-[#166534]'
                      : 'border-[#F4C7D0] bg-[#FDF2F4] text-[#9F1239]'
                  }`}
                >
                  {chk.status === 'PASSED' ? 'Passed' : chk.status}
                </span>
              </div>
            ))}
          </div>

          {sec.dependency_audit.vulnerabilities.length > 0 && (
            <div className="rounded border border-[#F4C7D0] bg-[#FDF2F4] p-4">
              <div className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-[#9F1239]">
                Detected Vulnerabilities ({sec.dependency_audit.vulnerability_count})
              </div>
              <div className="divide-y divide-[#F4C7D0] rounded border border-[#F4C7D0] bg-surface text-xs">
                {sec.dependency_audit.vulnerabilities.map((v, i) => (
                  <div key={i} className="px-3 py-2.5">
                    <strong className="text-ink">{v.package}</strong> ({v.version}) —{' '}
                    <span className="font-mono font-semibold text-[#9F1239]">{v.id}</span>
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
