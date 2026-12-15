import { useEffect, useState } from 'react';
import { BookOpen, Bot, ExternalLink } from 'lucide-react';
import { FailurePicker } from '../components/FailurePicker';
import { useFailureDetail, useFailures } from '../hooks/useFailures';

export function DiagnosisPage() {
  const { failures } = useFailures();
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedId && failures.length > 0) setSelectedId(failures[0].id);
  }, [failures, selectedId]);

  const { failure, loading } = useFailureDetail(selectedId ?? undefined);
  const diag = failure?.diagnosis_json;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">AI Diagnosis (Gemini)</h1>
        <p className="mt-1 text-sm text-slate-400">
          Structured root-cause analysis, error classification, and official documentation references.
        </p>
      </div>

      <FailurePicker failures={failures} selectedId={selectedId} onSelect={setSelectedId} />

      {loading ? (
        <div className="text-sm text-slate-400">Loading AI diagnosis...</div>
      ) : !diag ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No diagnosis available yet. Trigger a demo or wait for the pipeline to complete.
        </div>
      ) : (
        <div className="space-y-6">
          {diag.mode === 'demo_adapter' && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3.5 text-xs text-amber-300">
              <strong>Demo Adapter Notice:</strong> {diag.demo_notice || 'Running without GEMINI_API_KEY.'}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Error Classification</div>
              <div className="mt-1 text-lg font-bold text-sky-300">{diag.error_classification}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Confidence Score</div>
              <div className="mt-1 text-lg font-bold text-emerald-400">
                {Math.round((diag.confidence || 0) * 100)}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Analysis Engine</div>
              <div className="mt-1 text-sm font-semibold text-slate-200">{diag.model || diag.mode}</div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <Bot className="h-5 w-5 text-sky-400" />
              Root Cause &amp; Explanation
            </div>
            <div>
              <div className="text-xs font-semibold uppercase text-slate-400">Root Cause</div>
              <p className="mt-1 text-sm text-slate-100">{diag.root_cause}</p>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase text-slate-400">Why It Failed</div>
              <p className="mt-1 text-sm text-slate-300">{diag.explanation}</p>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase text-slate-400">Suggested Repair Approach</div>
              <p className="mt-1 text-sm text-emerald-300">{diag.repair_approach}</p>
            </div>
            {diag.affected_files && diag.affected_files.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase text-slate-400">Affected Files</div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {diag.affected_files.map((file) => (
                    <code
                      key={file}
                      className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                    >
                      {file}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-3 flex items-center gap-2 text-base font-semibold text-white">
              <BookOpen className="h-5 w-5 text-indigo-400" />
              Documentation References
            </div>
            <div className="space-y-3">
              {(failure?.doc_references_json || []).map((doc, idx) => (
                <a
                  key={idx}
                  href={doc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 hover:border-slate-700"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sky-300">{doc.title}</span>
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{doc.summary}</p>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
