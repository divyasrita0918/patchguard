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
        subtitle="Minimal unified diff, security validation rules, and side-by-side comparison."
        failures={failures}
        selectedId={selectedId}
        onSelect={setSelectedId}
        failure={failure}
      />

      {loading && !failure ? (
        <div className="text-sm text-slate-500">Loading proposed patch...</div>
      ) : !failure?.patch_diff ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-sm">
          No patch generated yet for this failure.
        </div>
      ) : (
        <div className="space-y-5">
          {failure.patch_validation_json && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
              <div className="flex items-center gap-2.5">
                {failure.patch_validation_json.valid ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <XCircle className="h-5 w-5 text-rose-600" aria-hidden="true" />
                )}
                <span className="text-sm font-semibold text-slate-900">
                  Patch Security Validator:{' '}
                  <span className={failure.patch_validation_json.valid ? 'text-emerald-600' : 'text-rose-600'}>
                    {failure.patch_validation_json.valid ? 'Passed' : 'Rejected'}
                  </span>
                </span>
              </div>
              <div className="font-mono text-xs text-slate-600">
                {failure.patch_validation_json.files_modified.join(', ')} ·{' '}
                <span className="font-semibold text-emerald-600">
                  +{failure.patch_validation_json.added_lines}
                </span>{' '}
                /{' '}
                <span className="font-semibold text-rose-600">
                  -{failure.patch_validation_json.removed_lines}
                </span>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Code2 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                Unified Diff
              </div>
              <button
                type="button"
                onClick={handleCopyDiff}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {copiedDiff ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy Diff
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-6">
              {failure.patch_diff.split('\n').map((line, i) => {
                let cls = 'block px-2 text-slate-800';
                if (line.startsWith('+') && !line.startsWith('+++'))
                  cls = 'block px-2 bg-emerald-50 text-emerald-800';
                else if (line.startsWith('-') && !line.startsWith('---'))
                  cls = 'block px-2 bg-rose-50 text-rose-800';
                else if (line.startsWith('@@'))
                  cls = 'block px-2 text-indigo-700 font-semibold';
                return (
                  <span key={i} className={cls}>
                    {line || ' '}
                  </span>
                );
              })}
            </pre>
          </div>

          {(failure.before_after_json || []).map((item, idx) => (
            <div key={idx} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 font-mono text-xs font-semibold text-slate-900">{item.file}</div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-rose-600">Before (Failing)</div>
                  <pre className="overflow-x-auto rounded-lg border border-rose-200 bg-rose-50/40 p-3 font-mono text-xs leading-5 text-slate-800">
                    {item.before}
                  </pre>
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-emerald-700">After (Patched)</div>
                  <pre className="overflow-x-auto rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 font-mono text-xs leading-5 text-slate-800">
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
