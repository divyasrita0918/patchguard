import type { JobStatus } from '../types';

const ACTIVE_STATUSES = new Set<JobStatus>(['RECEIVED', 'ANALYZING', 'PATCHING', 'VALIDATING']);

const STATUS_STYLES: Record<JobStatus, string> = {
  RECEIVED: 'bg-slate-100 text-slate-700 border-slate-300',
  ANALYZING: 'bg-sky-50 text-sky-700 border-sky-200',
  PATCHING: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  VALIDATING: 'bg-violet-50 text-violet-700 border-violet-200',
  AWAITING_APPROVAL: 'bg-amber-50 text-amber-800 border-amber-300',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  PR_CREATED: 'bg-teal-50 text-teal-700 border-teal-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  const isActive = ACTIVE_STATUSES.has(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${
        STATUS_STYLES[status] || STATUS_STYLES.RECEIVED
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full bg-current ${isActive ? 'animate-pulse' : ''}`}
        aria-hidden="true"
      />
      {status.replace(/_/g, ' ')}
    </span>
  );
}
