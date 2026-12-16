# PatchGuard — End-to-End Project Guide

> This document explains **what PatchGuard is**, **why it exists**, and **how every single piece works together from start to finish**—written for teammates who are seeing the project for the first time.

---

## 1. What Problem Does PatchGuard Solve?

When a developer pushes code to GitHub, **GitHub Actions** runs automated tests (`pytest`) and security checks (`pip-audit`). When a test fails:
1. A developer has to open GitHub Actions, scroll through long logs, and find the error.
2. Figure out *why* it failed and *which file* caused it.
3. Write a fix, run tests locally, and open a Pull Request.

**PatchGuard automates steps 1–3 safely**—and then **waits for a human** to click Approve before opening the Pull Request.

---

## 2. End-to-End Flow (Concrete Example)

Imagine a repository has `app/calculator.py` with a bug (`price + discount` instead of `price - discount`), and a test `tests/test_calculator.py` that fails:

```
AssertionError: assert 120.0 == 80.0
```

Here is **exactly** what PatchGuard does from the moment the test fails to the moment a Pull Request appears on GitHub:

### Step 1: Failure Happens on GitHub
- A developer pushes code to GitHub.
- GitHub Actions runs `.github/workflows/ci.yml` (`pytest` + `pip-audit`).
- `pytest` fails with exit code `1`.

### Step 2: GitHub Notifies PatchGuard (Webhook)
- GitHub sends an HTTP `POST` request (`workflow_run` event) to PatchGuard's backend endpoint: `/api/webhooks/github`.
- [`webhook_service.py`](backend/app/services/webhook_service.py) checks three things:
  1. **Signature:** Verifies `X-Hub-Signature-256` using `GITHUB_WEBHOOK_SECRET` (so nobody can spoof fake webhooks).
  2. **Allowlist:** Checks that the repository is allowed in `repositories` / `ALLOWED_REPOSITORIES`.
  3. **Deduplication:** Checks the `workflow_failures` SQLite table so the same failed run is never processed twice.
- A new `WorkflowFailure` row is saved in SQLite with status **`RECEIVED`**.
- FastAPI immediately returns `200 accepted` and starts the background worker (`run_repair_pipeline` in [`pipeline_worker.py`](backend/app/workers/pipeline_worker.py)).

### Step 3: Log Retrieval & Secret Redaction (`ANALYZING`)
- The worker updates the job status to **`ANALYZING`**.
- [`log_retriever.py`](backend/app/services/log_retriever.py) downloads the workflow logs zip from GitHub using [`github_client.py`](backend/app/services/github_client.py) (or runs local `pytest` on `sample-repo/` in Demo Mode).
- [`security_scanner.py`](backend/app/services/security_scanner.py) scans the logs with regexes (`redact_secrets`) and replaces any GitHub tokens, API keys, Bearer tokens, or private keys with `[REDACTED:...]`.

### Step 4: AI Root-Cause Diagnosis (`ANALYZING`)
- [`gemini_analyzer.py`](backend/app/services/gemini_analyzer.py) filters out any prompt-injection text inside the untrusted logs and sends them to the configured AI provider:
  - **Darkbloom AI** (`mode: "darkbloom_api"`), or
  - **Google Gemini** (`mode: "gemini_api"`), or
  - **Demo Adapter** (`mode: "demo_adapter"` when no keys are set).
- The AI returns structured JSON containing:
  - `root_cause` (what broke)
  - `error_classification` (`TEST_FAILURE`, `IMPORT_ERROR`, `SYNTAX_ERROR`, etc.)
  - `affected_files` (e.g., `["app/calculator.py"]`)
  - `explanation` & `repair_approach`
  - `confidence` (`0.0` – `1.0`)
  - `search_keywords`

### Step 5: Official Documentation Lookup (`ANALYZING`)
- [`documentation_search.py`](backend/app/services/documentation_search.py) uses `error_classification` and `search_keywords` to fetch relevant links from official Python / `pytest` / PyPI documentation.
- These links are saved in `doc_references_json` and shown in the dashboard.

### Step 6: Minimal Code Patch Generation (`PATCHING`)
- The worker updates the job status to **`PATCHING`**.
- [`claude_patcher.py`](backend/app/services/claude_patcher.py) reads the affected source file(s) and sends the diagnosis + docs + logs to:
  - **Darkbloom AI** (`mode: "darkbloom_api_patcher"`), or
  - **Claude Code CLI** (`mode: "claude_code_cli"`), or
  - **Google Gemini** (`mode: "gemini_api_patcher"`), or
  - **Demo Adapter** (`mode: "demo_adapter"`).
- Output is a **unified diff** (standard `git diff` format) changing only the minimal lines needed.

### Step 7: Patch Security Validation (`VALIDATING`)
- The worker updates the job status to **`VALIDATING`**.
- [`patch_validator.py`](backend/app/services/patch_validator.py) parses the diff with `unidiff` and **rejects** it immediately if:
  - It tries path traversal (`../`) or absolute paths (`/etc/passwd`).
  - It touches protected files (`.env`, `.git/`, `.github/workflows/`).
  - It exceeds size limits (`MAX_PATCH_LINES`, `MAX_PATCH_FILES`).
  - It introduces dangerous code (`eval(`, `exec(`, `os.system(`, `subprocess(..., shell=True)`, `curl | sh`).
- If invalid, the job transitions to **`FAILED`**.
- Otherwise, it also extracts `before` and `after` code blocks for the dashboard's side-by-side comparison view.

### Step 8: Isolated Docker Sandbox Testing (`VALIDATING`)
- [`docker_validator.py`](backend/app/services/docker_validator.py) creates a temporary directory with two copies of the repository:
  1. `baseline/` (original failing code)
  2. `patched/` (with the unified diff applied)
- It runs `pytest` on both inside a **hardened Docker container** (`sandbox/Dockerfile`):
  - Non-root user (`1000:1000`)
  - **No internet access** (`--network=none`)
  - All Linux capabilities dropped (`--cap-drop=ALL`, `no-new-privileges`)
  - Memory (`512m`), CPU (`0.5`), PIDs (`128`), and timeout (`90s`) limits
  - No host Docker socket mounted
- It compares the results: **baseline failed (`exit_code != 0`) AND patched passed (`exit_code == 0`)**.
- [`security_scanner.py`](backend/app/services/security_scanner.py) also runs `pip-audit` on `requirements.txt` to ensure no vulnerable dependencies are present.
- Finally, the temporary directory is deleted.

### Step 9: Human Review in the React Dashboard (`AWAITING_APPROVAL`)
- The worker updates the job status to **`AWAITING_APPROVAL`**.
- **PatchGuard NEVER auto-approves or auto-merges.**
- A developer opens the React dashboard (`http://localhost:5173`) and inspects:
  1. **Overview Dashboard** — stats & recent failures
  2. **GitHub Repositories** — connected/allowlisted repos
  3. **CI/CD Failure History** — search & filter all jobs
  4. **Failure Details** — redacted logs & step-by-step execution timeline
  5. **AI Diagnosis** — root cause, confidence, & doc links
  6. **Proposed Code Changes** — unified diff + Before/After comparison
  7. **Sandbox Validation** — baseline vs. patched `pytest` output & container controls
  8. **Security Scan Results** — `pip-audit` + static patch checks + secret redaction count
  9. **Human Approval** — reviewer enters name, optional comment, clicks **Approve** or **Reject**, and confirms in a modal dialog.

### Step 10: Pull Request Creation (`APPROVED` → `PR_CREATED`)
- Once the human confirms **Approve**, [`approval_service.py`](backend/app/services/approval_service.py) records the decision in `workflow_failures` and `audit_logs`, setting status to **`APPROVED`**.
- Clicking **Create GitHub Pull Request** triggers [`pr_creator.py`](backend/app/services/pr_creator.py):
  1. Creates a new branch on GitHub: `patchguard/fix-<id>-<short_sha>`.
  2. Commits the validated file changes to that branch.
  3. Opens a Pull Request targeting the base branch, with the root cause, proposed solution, and sandbox test results in the PR description.
- Job status becomes **`PR_CREATED`**, and the PR link appears in **Generated Pull Requests**.

---

## 3. System Architecture Diagram

```
┌─────────────────┐      Webhook (POST)      ┌──────────────────────────────┐
│  GitHub Actions │ ───────────────────────► │  FastAPI Backend (routes.py) │
└─────────────────┘                          └──────────────┬───────────────┘
                                                            │ spawns
                                                            ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                  Background Worker (pipeline_worker.py)                   │
│                                                                           │
│  1. log_retriever.py + security_scanner.py (fetch logs + redact secrets)  │
│  2. gemini_analyzer.py                     (Darkbloom / Gemini diagnosis) │
│  3. documentation_search.py                (official Python/pytest docs)  │
│  4. claude_patcher.py                      (Darkbloom / Claude / Gemini)  │
│  5. patch_validator.py                     (path & danger security rules) │
│  6. docker_validator.py + pip-audit        (isolated sandbox test run)    │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │ saves state
                                    ▼
                        ┌───────────────────────┐
                        │  SQLite (SQLAlchemy)  │
                        │  - repositories       │
                        │  - workflow_failures  │
                        │  - execution_history  │
                        │  - audit_logs         │
                        └───────────┬───────────┘
                                    │ REST API (/api/*)
                                    ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                 React + TypeScript Dashboard (10 Pages)                   │
│  Inspect Logs, Diagnosis, Diff, Sandbox, Security ─► Human Approves PR    │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │ POST /api/failures/{id}/pr
                                    ▼
                        ┌───────────────────────┐
                        │     pr_creator.py     │
                        │  Branch + Commit + PR │
                        └───────────────────────┘
```

---

## 4. Database Tables (SQLite)

Defined in [`backend/app/models/models.py`](backend/app/models/models.py):
- **`repositories`**: Connected GitHub repos (`full_name`, `default_branch`, `is_allowed`, `is_active`).
- **`workflow_failures`**: One row per CI failure; stores logs, diagnosis JSON, doc links, patch diff, before/after snippets, sandbox results, security scan, approval decision, and PR URL.
- **`execution_history`**: Timeline of every status transition (`RECEIVED` → `ANALYZING` → `PATCHING` → `VALIDATING` → `AWAITING_APPROVAL` → ...).
- **`audit_logs`**: Security audit trail (webhook rejections, repo connections, approvals, rejections, PR creations).

---

## 5. Why `sample-repo/` Exists

[`sample-repo/`](sample-repo/) is a tiny Python project with an intentional bug in `sample-repo/app/calculator.py` (`calculate_discount` adds instead of subtracts).
- When you click **Run Sample Repo Demo** in the dashboard, PatchGuard runs `pytest` on `sample-repo/`, sees it fail, diagnoses it, generates the 1-line fix, proves `pytest` passes in the sandbox, and lets you test the full Approval → PR flow **without needing a real GitHub repo**.
