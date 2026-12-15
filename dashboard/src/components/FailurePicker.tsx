import type { FailureSummary } from '../types';
import { StatusBadge } from './StatusBadge';

interface FailurePickerProps {
  failures: FailureSummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}

export function FailurePicker({ failures, selectedId, onSelect }: FailurePickerProps) {
  if (failures.length === 0) {
    return null;
  }

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div>
        <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
          Selected Workflow Failure
        </div>
        <div className="mt-1 text-sm text-slate-200">
          Inspecting job #{selectedId ?? failures[0].id}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <select
          value={selectedId ?? failures[0].id}
          onChange={(e) => onSelect(Number(e.target.value))}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
        >
          {failures.map((f) => (
            <option key={f.id} value={f.id}>
              #{f.id} — {f.repository_name} ({f.branch}) [{f.status}]
            </option>
          ))}
        </select>
        {selectedId && failures.find((f) => f.id === selectedId) && (
          <StatusBadge status={failures.find((f) => f.id === selectedId)!.status} />
        )}
      </div>
    </div>
  );
}
