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
        title="Root-Cause Diagnosis"
        subtitle="Error classification, trace explanation, repair plan, and documentation links."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-ink-muted">Loading diagnosis...</div>
      ) : !diag ? (
        <div className="border-t border-hairline py-8 text-sm text-ink-muted">
          No diagnosis recorded yet. Wait for analysis to finish or choose another run.
        </div>
      ) : (
        <div className="space-y-7">
          {diag.mode === 'demo_adapter' && (
            <div className="border-l-2 border-[#B45309] bg-[#FEF7EC] px-4 py-2.5 text-xs text-[#92400E]">
              <strong>Demo adapter:</strong> {diag.demo_notice || 'Running in demo mode.'}
            </div>
          )}

          {/* Hairline summary strip instead of 3 uniform cards */}
          <div className="grid grid-cols-1 divide-y divide-hairline border-y border-hairline md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="px-4 py-3.5">
              <div className="text-xs font-medium text-ink-subtle">Classification</div>
              <div className="mt-1 font-mono text-base font-semibold text-accent">
                {diag.error_classification}
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="flex items-center justify-between text-xs font-medium text-ink-subtle">
                <span>Model confidence</span>
                <span className="font-mono tabular-nums text-ink">{confidencePct}%</span>
              </div>
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded bg-recessed">
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>

            <div className="px-4 py-3.5">
              <div className="text-xs font-medium text-ink-subtle">Model</div>
              <div className="mt-1 truncate font-mono text-sm font-medium text-ink">
                {diag.model || diag.mode}
              </div>
            </div>
          </div>

          {/* Asymmetric 8/4 editorial split */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <section className="space-y-4 lg:col-span-8">
              <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
                <Bot className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
                Root-cause summary
              </div>

              <div className="space-y-4 rounded border border-hairline bg-surface p-5">
                <div>
                  <div className="text-xs font-medium text-ink-subtle">Root cause</div>
                  <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-ink">
                    {diag.root_cause}
                  </p>
                </div>

                <div className="border-t border-hairline pt-4">
                  <div className="text-xs font-medium text-ink-subtle">Trace explanation</div>
                  <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-ink-muted">
                    {diag.explanation}
                  </p>
                </div>

                <div className="border-t border-hairline pt-4">
                  <div className="text-xs font-medium text-ink-subtle">Repair approach</div>
                  <p className="mt-1 max-w-[65ch] text-sm font-medium leading-relaxed text-[#166534]">
                    {diag.repair_approach}
                  </p>
                </div>

                {diag.affected_files && diag.affected_files.length > 0 && (
                  <div className="border-t border-hairline pt-4">
                    <div className="text-xs font-medium text-ink-subtle">Affected files</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {diag.affected_files.map((file) => (
                        <code
                          key={file}
                          className="rounded border border-hairline bg-canvas px-2 py-0.5 text-xs text-ink"
                        >
                          {file}
                        </code>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <aside className="lg:col-span-4 lg:border-l lg:border-hairline lg:pl-7">
              <div className="mb-3 flex items-center gap-2 text-xs font-medium text-ink-muted">
                <BookOpen className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
                Documentation
              </div>
              {(failure?.doc_references_json || []).length === 0 ? (
                <div className="border-t border-hairline pt-3 text-xs text-ink-muted">
                  No documentation references attached.
                </div>
              ) : (
                <div className="divide-y divide-hairline border-t border-hairline">
                  {(failure?.doc_references_json || []).map((doc, idx) => (
                    <a
                      key={idx}
                      href={doc.url}
                      target="_blank"
                      rel="noreferrer"
                      className="group block py-3 transition-colors focus-visible:outline-none"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium text-accent group-hover:underline">
                          {doc.title}
                        </span>
                        <ExternalLink
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle group-hover:text-accent"
                          aria-hidden="true"
                        />
                      </div>
                      <p className="mt-1 max-w-[55ch] text-xs leading-relaxed text-ink-muted">
                        {doc.summary}
                      </p>
                    </a>
                  ))}
                </div>
              )}
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
