import { useState } from 'react';
import { Check, CheckCircle2, Code2, Copy, XCircle } from 'lucide-react';
import { InspectorHeader } from '../components/InspectorHeader';
import { useInspectedFailure } from '../hooks/useFailures';

export function PatchViewerPage() {
  const { failures, selectedId, setSelectedId, failure, loading } = useInspectedFailure();
  const [copiedDiff, setCopiedDiff] = useState(false);

  const handleCopyDiff = async () => {
    if (!failure?.patch_diff) return;
    await navigator.clipboard.writeText(failure.patch_diff);
    setCopiedDiff(true);
    window.setTimeout(() => setCopiedDiff(false), 1800);
  };

  return (
    <div className="space-y-6">
      <InspectorHeader
        title="Proposed Code Changes"
        subtitle="Minimal unified diff, policy checks, and side-by-side file comparison."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-ink-muted">Loading proposed patch...</div>
      ) : !failure?.patch_diff ? (
        <div className="border-t border-hairline py-8 text-sm text-ink-muted">
          No patch generated yet for this failure.
        </div>
      ) : (
        <div className="space-y-6">
          {failure.patch_validation_json && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded border border-hairline bg-surface px-4 py-3">
              <div className="flex items-center gap-2">
                {failure.patch_validation_json.valid ? (
                  <CheckCircle2 className="h-4 w-4 text-[#166534]" aria-hidden="true" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#9F1239]" aria-hidden="true" />
                )}
                <span className="text-sm font-medium text-ink">
                  Diff policy validator:{' '}
                  <strong
                    className={
                      failure.patch_validation_json.valid ? 'text-[#166534]' : 'text-[#9F1239]'
                    }
                  >
                    {failure.patch_validation_json.valid ? 'Passed' : 'Rejected'}
                  </strong>
                </span>
              </div>
              <div className="font-mono text-xs text-ink-muted">
                {failure.patch_validation_json.files_modified.join(', ')} ·{' '}
                <span className="font-semibold text-[#166534]">
                  +{failure.patch_validation_json.added_lines}
                </span>{' '}
                /{' '}
                <span className="font-semibold text-[#9F1239]">
                  -{failure.patch_validation_json.removed_lines}
                </span>
              </div>
            </div>
          )}

          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
                <Code2 className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
                Unified diff
              </div>
              <button
                type="button"
                onClick={handleCopyDiff}
                className="inline-flex items-center gap-1.5 rounded border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-recessed"
              >
                {copiedDiff ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#166534]" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy diff
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded border border-hairline bg-surface p-3.5 font-mono text-xs leading-6">
              {failure.patch_diff.split('\n').map((line, i) => {
                let cls = 'block px-2 text-ink';
                if (line.startsWith('+') && !line.startsWith('+++'))
                  cls = 'block px-2 bg-[#EFF6F1] text-[#166534]';
                else if (line.startsWith('-') && !line.startsWith('---'))
                  cls = 'block px-2 bg-[#FDF2F4] text-[#9F1239]';
                else if (line.startsWith('@@'))
                  cls = 'block px-2 text-accent font-semibold';
                return (
                  <span key={i} className={cls}>
                    {line || ' '}
                  </span>
                );
              })}
            </pre>
          </div>

          {(failure.before_after_json || []).map((item, idx) => (
            <div key={idx} className="space-y-2.5 border-t border-hairline pt-5">
              <div className="font-mono text-xs font-semibold text-ink">{item.file}</div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-medium text-[#9F1239]">
                    Before
                  </div>
                  <pre className="overflow-x-auto rounded border border-[#F4C7D0] bg-[#FDF2F4]/60 p-3 font-mono text-xs leading-5 text-ink">
                    {item.before}
                  </pre>
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-medium text-[#166534]">
                    After
                  </div>
                  <pre className="overflow-x-auto rounded border border-[#C1DEC9] bg-[#EFF6F1]/60 p-3 font-mono text-xs leading-5 text-ink">
                    {item.after}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
