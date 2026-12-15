import type { JobStatus } from '../types';

const STATUS_STYLES: Record<JobStatus, string> = {
  RECEIVED: 'bg-slate-800 text-slate-300 border-slate-700',
  ANALYZING: 'bg-sky-950/80 text-sky-300 border-sky-700/60',
  PATCHING: 'bg-indigo-950/80 text-indigo-300 border-indigo-700/60',
  VALIDATING: 'bg-amber-950/80 text-amber-300 border-amber-700/60',
  AWAITING_APPROVAL: 'bg-yellow-950/80 text-yellow-300 border-yellow-600/70',
  APPROVED: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/60',
  REJECTED: 'bg-rose-950/80 text-rose-300 border-rose-700/60',
  PR_CREATED: 'bg-teal-950/80 text-teal-300 border-teal-600/70',
  FAILED: 'bg-red-950/80 text-red-300 border-red-700/60',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide ${
        STATUS_STYLES[status] || STATUS_STYLES.RECEIVED
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {status.replace(/_/g, ' ')}
    </span>
  );
}
