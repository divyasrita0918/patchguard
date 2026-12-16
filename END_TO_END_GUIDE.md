# PatchGuard — Detailed End-to-End Project Explanation

**PatchGuard** is an AI-powered DevSecOps platform that automatically detects GitHub Actions CI/CD failures, analyzes failure logs, searches official documentation, generates minimal code patches, validates those patches inside an isolated Docker sandbox, and creates GitHub Pull Requests **only after explicit human approval**.

---

## 1. Why PatchGuard Exists (Problem & Solution)

When a CI/CD pipeline fails on GitHub Actions, developers normally have to:
1. Open the failed workflow run and read through hundreds of lines of logs.
2. Identify the root cause, error type, and broken file(s).
3. Look up documentation and write a fix.
4. Re-run tests and security scans locally.
5. Create a branch, commit the fix, and open a Pull Request.

**PatchGuard automates steps 1–4 safely** and presents everything (logs, AI diagnosis, diff, sandbox test comparison, and `pip-audit` results) in a dark-themed React dashboard. A human engineer reviews the evidence and clicks **Approve** before any branch or Pull Request is created.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    GH["GitHub Repository & Actions"] -->|"POST /api/webhooks/github (HMAC-SHA256)"| API["FastAPI Backend (routes.py)"]
    API -->|"Dispatches Background Job"| WORKER["Pipeline Worker (pipeline_worker.py)"]

    subgraph Pipeline["Automated Repair Pipeline"]
        WORKER --> LOGS["Log Retriever & Secret Redaction"]
        LOGS --> AI_DIAG["AI Root-Cause Analysis (Darkbloom / Gemini)"]
        AI_DIAG --> DOCS["Official Documentation Search"]
        DOCS --> PATCH["Minimal Patch Generator (Darkbloom / Claude / Gemini)"]
        PATCH --> VALIDATE["Patch Security Validator (unidiff + path rules)"]
        VALIDATE --> SANDBOX["Isolated Docker Sandbox (pytest + pip-audit)"]
    end

    SANDBOX -->|"Saves Results"| DB[("SQLite + SQLAlchemy")]
    API <-->|"Reads & Updates"| DB
    UI["React + TypeScript Dashboard (10 Pages)"] <-->|"REST API (/api/*)"| API
    UI -->|"Human Clicks Approve + Create PR"| PR["PR Creator (pr_creator.py)"]
    PR -->|"Creates Branch, Commit & PR"| GH
```

---

## 3. End-to-End Sequence Flow

This sequence diagram shows every interaction from a failing commit to an opened Pull Request:

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant GH as GitHub Actions
    participant API as FastAPI Webhook
    participant Worker as Pipeline Worker
    participant AI as AI Provider (Darkbloom / Gemini / Claude)
    participant Sandbox as Docker Sandbox (--network=none)
    participant UI as React Dashboard
    actor Reviewer as Human Reviewer

    Dev->>GH: Push code with failing test
    GH->>GH: Run pytest & pip-audit (fails)
    GH->>API: POST /api/webhooks/github (workflow_run)
    API->>API: Verify HMAC-SHA256, allowlist & deduplication
    API-->>GH: 200 Accepted
    API->>Worker: Start background repair job (RECEIVED)

    Worker->>GH: Download workflow logs zip
    Worker->>Worker: Redact secrets & filter prompt injection
    Worker->>AI: Send sanitized logs for root-cause JSON (ANALYZING)
    AI-->>Worker: Root cause, classification, affected files, confidence
    Worker->>Worker: Search official Python / pytest docs

    Worker->>AI: Send diagnosis + source files for minimal diff (PATCHING)
    AI-->>Worker: Unified diff patch

    Worker->>Worker: Validate diff paths & dangerous patterns (VALIDATING)
    Worker->>Sandbox: Run baseline pytest vs patched pytest + pip-audit
    Sandbox-->>Worker: Baseline failed (1) -> Patched passed (0)
    Worker->>Worker: Set status to AWAITING_APPROVAL

    Reviewer->>UI: Inspect logs, AI diagnosis, diff, sandbox & security
    Reviewer->>UI: Click Approve Patch + Confirm
    UI->>API: POST /api/failures/{id}/approval (APPROVED)
    Reviewer->>UI: Click Create GitHub Pull Request
    UI->>API: POST /api/failures/{id}/pr
    API->>GH: Create branch patchguard/fix-*, commit & open PR (PR_CREATED)
    API-->>UI: Display PR URL
```

---

## 4. Job Lifecycle State Machine

Every tracked failure moves strictly through these states in [`models.py`](backend/app/models/models.py) and [`pipeline_worker.py`](backend/app/workers/pipeline_worker.py):

```mermaid
stateDiagram-v2
    [*] --> RECEIVED: Webhook or Demo Trigger
    RECEIVED --> ANALYZING: Fetch logs, redact secrets, AI diagnosis, docs
    ANALYZING --> PATCHING: Generate minimal unified diff
    PATCHING --> VALIDATING: Security diff checks + Docker sandbox
    VALIDATING --> FAILED: Unsafe patch or pipeline error
    VALIDATING --> AWAITING_APPROVAL: Validation complete
    AWAITING_APPROVAL --> APPROVED: Human confirms Approve
    AWAITING_APPROVAL --> REJECTED: Human confirms Reject
    APPROVED --> PR_CREATED: Branch + Commit + GitHub PR opened
```

---

## 5. Detailed Module-by-Module Breakdown

### Backend Core (`backend/app/`)
| File | Responsibility |
| :--- | :--- |
| [`main.py`](backend/app/main.py) | FastAPI app entry point, CORS configuration, and database initialization on startup. |
| [`config.py`](backend/app/config.py) | Loads environment settings (`.env`) for AI providers, GitHub, Docker limits, and allowlists. |
| [`database.py`](backend/app/database.py) | SQLite + SQLAlchemy engine, foreign key enforcement, and `get_db` session dependency. |
| [`api/routes.py`](backend/app/api/routes.py) | All REST endpoints (`/api/health`, `/api/status`, `/api/stats`, `/api/repositories`, `/api/webhooks/github`, `/api/failures`, `/api/failures/{id}/approval`, `/api/failures/{id}/pr`, `/api/prs`, `/api/demo/trigger`). |
| [`workers/pipeline_worker.py`](backend/app/workers/pipeline_worker.py) | Background orchestrator running log retrieval → AI diagnosis → docs search → patch generation → patch validation → Docker sandbox → security scan. |

### Services (`backend/app/services/`)
| Service | What It Does |
| :--- | :--- |
| [`webhook_service.py`](backend/app/services/webhook_service.py) | Verifies `X-Hub-Signature-256` in constant time, enforces repository allowlisting, deduplicates `github_run_id`, and creates `WorkflowFailure` records. |
| [`github_client.py`](backend/app/services/github_client.py) | Talks to GitHub REST API v3: fetches repo metadata, downloads workflow log zips, reads files, creates branches, commits file updates, and opens PRs. |
| [`log_retriever.py`](backend/app/services/log_retriever.py) | Downloads workflow logs from GitHub (or captures local `pytest` output from `sample-repo/` in Demo Mode) and redacts secrets. |
| [`gemini_analyzer.py`](backend/app/services/gemini_analyzer.py) | Filters prompt-injection phrases from logs and calls **Darkbloom AI** or **Google Gemini** to return structured root-cause JSON (or uses the labeled Demo Adapter if no keys are set). |
| [`documentation_search.py`](backend/app/services/documentation_search.py) | Retrieves relevant official Python, `pytest`, and PyPI documentation links to support code repair. |
| [`claude_patcher.py`](backend/app/services/claude_patcher.py) | Generates minimal unified diffs using **Darkbloom AI**, **Claude Code CLI**, or **Google Gemini** (or Demo Adapter). |
| [`patch_validator.py`](backend/app/services/patch_validator.py) | Parses diffs with `unidiff`; blocks `..` traversal, absolute paths, `.env`/`.github/workflows/` edits, oversized diffs, and dangerous patterns; extracts Before/After code snippets. |
| [`docker_validator.py`](backend/app/services/docker_validator.py) | Copies the repo into an isolated temp directory, runs baseline `pytest`, applies the diff, runs patched `pytest` + `pip-audit` inside a hardened non-root Docker container (`--network=none`), and cleans up. |
| [`security_scanner.py`](backend/app/services/security_scanner.py) | Redacts secrets (`ghp_`, `AIza`, `sk-`, `AKIA`, Bearer tokens, private keys), scans diffs for dangerous calls (`eval`, `exec`, `shell=True`, `os.system`), and runs `pip-audit`. |
| [`approval_service.py`](backend/app/services/approval_service.py) | Requires `confirmed=true` and `AWAITING_APPROVAL` status before recording `APPROVED` or `REJECTED` with reviewer name, comment, and audit log. |
| [`pr_creator.py`](backend/app/services/pr_creator.py) | Builds a rich PR body (root cause, fix summary, baseline vs. patched exit codes, security scan status), creates branch `patchguard/fix-*`, commits files, and opens a GitHub PR without auto-merging. |

---

## 6. Database Schema (`SQLite`)

```mermaid
erDiagram
    REPOSITORIES ||--o{ WORKFLOW_FAILURES : "has many"
    WORKFLOW_FAILURES ||--o{ EXECUTION_HISTORY : "tracks stages"

    REPOSITORIES {
        int id PK
        string full_name UK
        string default_branch
        boolean is_allowed
        boolean is_active
    }

    WORKFLOW_FAILURES {
        int id PK
        int repository_id FK
        string github_run_id
        string workflow_name
        string branch
        string commit_sha
        string status
        text redacted_logs
        json diagnosis_json
        text patch_diff
        json sandbox_result_json
        json security_scan_json
        string approval_status
        string pr_url
    }

    EXECUTION_HISTORY {
        int id PK
        int failure_id FK
        string from_status
        string to_status
        string stage
        text message
    }

    AUDIT_LOGS {
        int id PK
        string event_type
        string actor
        string repository
        int failure_id
    }
```

---

## 7. Frontend Dashboard (`dashboard/src/pages/`)

The React + TypeScript + Tailwind CSS dashboard connects directly to `/api/*` and includes **10 pages**:

1. **Overview Dashboard** (`OverviewPage.tsx`) — Live stats cards, recent failures, and a **Run Sample Repo Demo** button.
2. **GitHub Repositories** (`RepositoriesPage.tsx`) — Connect repositories, toggle allowlist status, and remove repositories.
3. **CI/CD Failure History** (`FailureHistoryPage.tsx`) — Search by repo/branch/commit and filter by job status.
4. **Failure Details** (`FailureDetailPage.tsx`) — Metadata, redacted workflow logs, and step-by-step execution timeline.
5. **AI Diagnosis** (`DiagnosisPage.tsx`) — Root cause, classification, confidence score, affected files, and documentation links.
6. **Proposed Code Changes** (`PatchViewerPage.tsx`) — Syntax-highlighted unified diff, patch validator status, and side-by-side Before/After view.
7. **Sandbox Validation** (`SandboxPage.tsx`) — Baseline vs. patched `pytest` exit codes/logs and Docker isolation controls.
8. **Security Scan Results** (`SecurityScanPage.tsx`) — `pip-audit` vulnerabilities, static patch security checks, and secret redaction count.
9. **Human Approval** (`ApprovalPage.tsx`) — Reviewer form, confirmation modal, Approve/Reject actions, and **Create GitHub Pull Request** button.
10. **Generated Pull Requests** (`PullRequestsPage.tsx`) — List of all created PRs with direct GitHub links.
