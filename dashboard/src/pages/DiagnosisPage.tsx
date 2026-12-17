import { BookOpen, Bot, ExternalLink } from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';

export function DiagnosisPage() {
  const { failures, selectedId, setSelectedId, failure, loading } = useInspectedFailure();
  const diag = failure?.diagnosis_json;
  const confidencePct = Math.round((diag?.confidence || 0) * 100);

  return (
    <div className="space-y-6">
      <InspectorHeader
        title="AI Diagnosis"
        subtitle="Structured root-cause classification, failure explanation, and official documentation links."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-slate-500">Loading AI diagnosis...</div>
      ) : !diag ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No diagnosis available yet. Wait for the pipeline to complete or select another failure.
        </div>
      ) : (
        <div className="space-y-5">
          {diag.mode === 'demo_adapter' && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-800">
              <strong>Demo Adapter:</strong> {diag.demo_notice || 'Running in demo mode.'}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Classification
              </div>
              <div className="mt-1.5 text-lg font-bold text-indigo-700">
                {diag.error_classification}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
                <span>Confidence</span>
                <span className="font-mono font-semibold text-indigo-600">{confidencePct}%</span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-sky-500 transition-all"
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
                AI Model
              </div>
              <div className="mt-1.5 truncate font-mono text-sm font-semibold text-slate-800">
                {diag.model || diag.mode}
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Bot className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              Root Cause Analysis
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Root Cause
              </div>
              <p className="mt-1 text-sm leading-relaxed text-slate-900">{diag.root_cause}</p>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Why It Failed
              </div>
              <p className="mt-1 text-sm leading-relaxed text-slate-700">{diag.explanation}</p>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Suggested Repair Approach
              </div>
              <p className="mt-1 text-sm leading-relaxed font-medium text-emerald-700">
                {diag.repair_approach}
              </p>
            </div>
            {diag.affected_files && diag.affected_files.length > 0 && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Affected Files
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {diag.affected_files.map((file) => (
                    <code
                      key={file}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800"
                    >
                      {file}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BookOpen className="h-4 w-4 text-sky-600" aria-hidden="true" />
              Documentation References
            </div>
            {(failure?.doc_references_json || []).length === 0 ? (
              <div className="text-xs text-slate-500">No documentation references attached.</div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(failure?.doc_references_json || []).map((doc, idx) => (
                  <a
                    key={idx}
                    href={doc.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-lg border border-slate-200 bg-slate-50 p-3.5 transition hover:border-indigo-300 hover:bg-indigo-50/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-indigo-700">{doc.title}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{doc.summary}</p>
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
