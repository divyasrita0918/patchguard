export type JobStatus =
  | 'RECEIVED'
  | 'ANALYZING'
  | 'PATCHING'
  | 'VALIDATING'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'PR_CREATED'
  | 'FAILED';

export interface SystemStatus {
  app_name: string;
  version: string;
  environment: string;
  deepseek_configured: boolean;
  darkbloom_configured: boolean;
  gemini_configured: boolean;
  claude_configured: boolean;
  github_configured: boolean;
  webhook_secret_configured: boolean;
  docker_available: boolean;
  require_docker_sandbox?: boolean;
  api_auth_enabled?: boolean;
  demo_mode_active: boolean;
}

export interface DashboardStats {
  total_repositories: number;
  total_failures: number;
  awaiting_approval: number;
  prs_created: number;
  validated_passed: number;
  failed_jobs: number;
  rejected_jobs: number;
  success_rate: number;
  status_breakdown: Record<string, number>;
}

export interface Repository {
  id: number;
  full_name: string;
  owner: string;
  name: string;
  default_branch: string;
  language: string;
  description: string | null;
  html_url: string | null;
  is_allowed: boolean;
  is_active: boolean;
  local_path: string | null;
  created_at: string;
  updated_at: string;
  failure_count: number;
}

export interface ExecutionHistoryItem {
  id: number;
  failure_id: number;
  from_status: string | null;
  to_status: string;
  stage: string;
  message: string;
  details_json: Record<string, unknown> | null;
  created_at: string;
}

export interface FailureSummary {
  id: number;
  repository_id: number;
  repository_name: string;
  github_run_id: string;
  workflow_name: string;
  branch: string;
  commit_sha: string;
  commit_message: string | null;
  actor: string | null;
  html_url: string | null;
  status: JobStatus;
  is_demo: boolean;
  error_message: string | null;
  approval_status: string;
  pr_url: string | null;
  pr_number: number | null;
  diagnosis_category: string | null;
  diagnosis_confidence: number | null;
  sandbox_passed: boolean | null;
  security_passed: boolean | null;
  health_before_pct?: number | null;
  health_after_pct?: number | null;
  created_at: string;
  updated_at: string;
}

export interface BeforeAfterItem {
  file: string;
  added: number;
  removed: number;
  before: string;
  after: string;
}

export interface DocReference {
  title: string;
  url: string;
  source: string;
  summary: string;
  retrieval_mode?: string;
}

export interface FailureDetail extends FailureSummary {
  redacted_logs: string | null;
  secrets_redacted_count: number;
  diagnosis_json: {
    mode?: string;
    demo_notice?: string;
    model?: string;
    root_cause?: string;
    error_classification?: string;
    affected_files?: string[];
    explanation?: string;
    repair_approach?: string;
    confidence?: number;
    search_keywords?: string[];
  } | null;
  doc_references_json: DocReference[] | null;
  patch_diff: string | null;
  before_after_json: BeforeAfterItem[] | null;
  patch_validation_json: {
    valid: boolean;
    errors: string[];
    files_modified: string[];
    added_lines: number;
    removed_lines: number;
  } | null;
  sandbox_result_json: {
    execution_mode: string;
    fallback_reason?: string | null;
    passed: boolean;
    improvement_verified: boolean;
    applied_files: string[];
    baseline: {
      exit_code: number;
      passed: boolean;
      output: string;
      timed_out: boolean;
      test_metrics?: {
        passed: number;
        failed: number;
        errors: number;
        skipped: number;
        executed: number;
        total: number;
        pass_rate: number;
        collection_error: boolean;
      };
    };
    patched: {
      exit_code: number;
      passed: boolean;
      output: string;
      timed_out: boolean;
      test_metrics?: {
        passed: number;
        failed: number;
        errors: number;
        skipped: number;
        executed: number;
        total: number;
        pass_rate: number;
        collection_error: boolean;
      };
    };
    health_comparison?: {
      before_pct: number;
      after_pct: number;
      delta_pct: number;
      before_passed: number;
      before_total: number;
      after_passed: number;
      after_total: number;
      before_collection_error: boolean;
      after_collection_error: boolean;
    };
    security_controls?: Record<string, unknown>;
  } | null;
  security_scan_json: {
    passed: boolean;
    patch_findings_count: number;
    patch_security_findings: Array<{ rule: string; file: string; severity: string; snippet: string }>;
    secrets_redacted_from_logs: number;
    dependency_audit: {
      executed: boolean;
      passed: boolean;
      vulnerability_count: number;
      vulnerabilities: Array<{ package: string; version: string; id: string; fix_versions: string[] }>;
      summary: string;
    };
    checks: Array<{ name: string; status: string; details: string }>;
  } | null;
  approved_by: string | null;
  approval_comment: string | null;
  approved_at: string | null;
  pr_branch: string | null;
  pr_body: string | null;
  history: ExecutionHistoryItem[];
}
