import type { JobStatus } from '../types';

const STATUS_LABELS: Record<JobStatus, string> = {
  RECEIVED: 'Received',
  ANALYZING: 'Analyzing',
  PATCHING: 'Patching',
  VALIDATING: 'Validating',
  AWAITING_APPROVAL: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PR_CREATED: 'PR created',
  FAILED: 'Failed',
};

const STATUS_STYLES: Record<JobStatus, string> = {
  RECEIVED: 'bg-recessed text-ink-muted border-hairline',
  ANALYZING: 'bg-recessed text-ink border-[#CFC9BC]',
  PATCHING: 'bg-recessed text-ink border-[#CFC9BC]',
  VALIDATING: 'bg-recessed text-ink border-[#CFC9BC]',
  AWAITING_APPROVAL: 'bg-accent-tint text-accent border-[#BFD0F5]',
  APPROVED: 'bg-accent-tint text-accent border-[#BFD0F5]',
  REJECTED: 'bg-[#FDF2F4] text-[#9F1239] border-[#F4C7D0]',
  PR_CREATED: 'bg-[#EFF6F1] text-[#166534] border-[#C1DEC9]',
  FAILED: 'bg-[#FDF2F4] text-[#9F1239] border-[#F4C7D0]',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
        STATUS_STYLES[status] || STATUS_STYLES.RECEIVED
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-[1px] bg-current" aria-hidden="true" />
      {STATUS_LABELS[status] || status.replace(/_/g, ' ')}
    </span>
  );
}
