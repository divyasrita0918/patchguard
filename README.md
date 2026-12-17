# PatchGuard

**AI-Powered CI/CD Failure Detection & Automated Code Repair**

> **New to the project?** Read [`END_TO_END_GUIDE.md`](END_TO_END_GUIDE.md) first for a plain-English, step-by-step explanation of how the entire system works from a failed test to a Pull Request.

PatchGuard watches your GitHub Actions CI/CD pipeline. When a build or `pytest` run fails, PatchGuard automatically reads the logs, diagnoses the root cause with AI, searches official docs, generates a minimal code fix, tests that fix inside an isolated Docker sandbox, and waits for **human approval** before opening a GitHub Pull Request.

---

## How It Works (Step by Step)

1. **Failure Detected:** A developer pushes code → GitHub Actions runs `pytest` + `pip-audit` → CI fails → GitHub sends a signed webhook to PatchGuard (`POST /api/webhooks/github`).
2. **Logs & Secret Redaction:** PatchGuard downloads the workflow logs and automatically strips any tokens/API keys before storing or sending them to AI.
3. **AI Diagnosis:** Sends the sanitized logs to **Darkbloom AI** (or **Google Gemini**) to identify the root cause, error type, and affected files as structured JSON.
4. **Docs Lookup:** Fetches relevant official Python / `pytest` documentation links.
5. **Minimal Patch Generation:** Generates a minimal unified diff (`git diff`) using **Darkbloom AI**, **Claude Code CLI**, or **Gemini**.
6. **Security & Sandbox Validation:**
   - Rejects unsafe diffs (path traversal `..`, `.env` or `.github/workflows/` edits, `eval()`, `shell=True`, etc.).
   - Runs `pytest` (baseline vs. patched) and `pip-audit` inside an isolated non-root Docker container with **no network access** (`--network=none`).
7. **Human Approval Gate:** Displays the logs, AI diagnosis, before/after diff, and sandbox test results in the React dashboard. Nothing is merged or pushed without explicit human confirmation.
8. **Pull Request Created:** After approval, PatchGuard creates a `patchguard/fix-*` branch, commits the validated patch, and opens a GitHub PR (never auto-merged).

### Job States
```
RECEIVED → ANALYZING → PATCHING → VALIDATING → AWAITING_APPROVAL → APPROVED / REJECTED → PR_CREATED (or FAILED)
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Python 3.11+, FastAPI, SQLAlchemy, SQLite, `httpx`, `unidiff` |
| **AI Providers** | **Darkbloom AI** (OpenAI-compatible), **Google Gemini**, or **Claude Code CLI** |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS |
| **Sandbox & Security** | Docker (`--network=none`, non-root), `pip-audit`, HMAC-SHA256 webhooks |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`) |

---

## Project Structure

```text
PatchGuard/
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI entry point
│   │   ├── config.py                # Environment variables & provider settings
│   │   ├── database.py              # SQLite + SQLAlchemy setup
│   │   ├── models/models.py         # DB tables (Repository, WorkflowFailure, AuditLog)
│   │   ├── schemas/schemas.py       # API request/response schemas
│   │   ├── api/routes.py            # All REST & webhook endpoints (/api/...)
│   │   ├── workers/pipeline_worker.py # Background pipeline runner
│   │   ├── services/
│   │   │   ├── github_client.py     # GitHub REST API client
│   │   │   ├── webhook_service.py   # Signature check, allowlist, deduplication
│   │   │   ├── log_retriever.py     # Downloads logs & redacts secrets
│   │   │   ├── gemini_analyzer.py   # AI root-cause analysis (Darkbloom / Gemini)
│   │   │   ├── documentation_search.py # Official docs lookup
│   │   │   ├── claude_patcher.py    # Minimal diff generator (Darkbloom / Claude / Gemini)
│   │   │   ├── patch_validator.py   # Diff security & path traversal checks
│   │   │   ├── docker_validator.py  # Isolated Docker sandbox runner
│   │   │   ├── security_scanner.py  # pip-audit + static patch checks
│   │   │   ├── approval_service.py  # Human approval/rejection logic
│   │   │   └── pr_creator.py        # GitHub branch, commit, and PR creation
│   │   └── tests/test_patchguard.py # Automated unit & integration tests
│   ├── requirements.txt
│   └── Dockerfile
├── dashboard/                       # React + TypeScript + Tailwind UI (10 pages)
├── sandbox/Dockerfile               # Hardened non-root Python sandbox image
├── sample-repo/                     # Sample Python app with an intentional bug for demos
├── .github/workflows/ci.yml         # CI workflow for PatchGuard & target repos
├── docker-compose.yml               # Runs backend + dashboard together
└── .env.example                     # Template for environment variables
```

---

## Quick Start (Local Development)

### 1. Set Up Environment Variables
```powershell
copy .env.example .env
```
Edit `.env` depending on how you want to run:

- **Demo Mode (no API keys needed):**
  Keep `ALLOW_DEMO_MODE=true`. You can click **Run Sample Repo Demo** in the dashboard to test the full workflow against `sample-repo/`.
- **Live Mode with Darkbloom (recommended):**
  ```env
  AI_PROVIDER=darkbloom
  DARKBLOOM_API_KEY=your_darkbloom_key
  DARKBLOOM_BASE_URL=https://api.darkbloom.dev/v1
  DARKBLOOM_MODEL=gemma-3-27b-it

  GITHUB_TOKEN=your_github_fine_grained_pat
  GITHUB_WEBHOOK_SECRET=your_random_secret
  ALLOWED_REPOSITORIES=owner/your-repo
  ALLOW_DEMO_MODE=false
  ```
- **Live Mode with Free Gemini API:**
  Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY=your_google_ai_studio_key` instead of Darkbloom.

### 2. Start Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
*(API docs available at `http://localhost:8000/docs`)*

### 3. Start Frontend Dashboard
```powershell
cd dashboard
npm install
npm run dev
```
Open `http://localhost:5173`.

### 4. Build the Docker Sandbox (For Isolated Test Execution)
```powershell
docker build -t patchguard-sandbox:latest -f sandbox/Dockerfile .
```

### 5. Or Run Everything with Docker Compose
```powershell
docker compose up --build -d
```

---

## Connecting a Real GitHub Repository

1. **Create a GitHub Token:** Fine-grained PAT with **Actions (Read)**, **Contents (Read & Write)**, and **Pull requests (Read & Write)** on your target repo.
2. **Connect in Dashboard:** Open `http://localhost:5173/repositories` → enter `owner/repo` → click **Connect Repository**.
3. **Add CI Workflow:** Copy `.github/workflows/ci.yml` into your target Python repo.
4. **Expose Backend & Add Webhook:**
   - Run `ngrok http 8000` (if running locally).
   - In your GitHub repo: **Settings → Webhooks → Add webhook**:
     - **Payload URL:** `https://<your-ngrok-url>/api/webhooks/github`
     - **Content type:** `application/json`
     - **Secret:** Same as `GITHUB_WEBHOOK_SECRET` in `.env`
     - **Events:** Select **Workflow runs** only.
5. **Test It:** Push a failing `pytest` commit to your target repo, watch PatchGuard analyze and validate the fix, then approve it in **Human Approval** to open a real PR.

---

## Running Tests

```powershell
cd backend
$env:PYTHONPATH="."
pytest -v
```
All 13 unit & integration tests (webhooks, secret redaction, patch security, DeepSeek/Darkbloom/Gemini mocking, sandbox validation, auto-poller, human approval, and PR creation) should pass.

---

## Built-in Security Controls
- **Webhook verification:** Constant-time HMAC-SHA256 (`X-Hub-Signature-256`).
- **Repository allowlist & deduplication:** Blocks unapproved repos and duplicate webhook runs.
- **Secret redaction & prompt-injection filtering:** Strips tokens/keys and neutralizes injection text in logs.
- **Patch validator:** Blocks `..` path traversal, `.env`/`.github/workflows/` edits, `eval()`, `exec()`, and `shell=True`.
- **Hardened Docker sandbox:** Non-root (`1000:1000`), `--network=none`, `--cap-drop=ALL`, memory/CPU/PID limits, and timeouts.
- **Human-in-the-loop:** Patches are never auto-approved or auto-merged.

---

## Team Ownership Split (4-Person Structure)

| Role | Focus Area | Owned Files / Modules |
| :--- | :--- | :--- |
| **Divya Srita — Backend Core & GitHub** | FastAPI API, SQLite persistence, webhooks, log retrieval, approval state, and PR creation | `main.py`, `config.py`, `database.py`, `models.py`, `schemas.py`, `routes.py`, `github_client.py`, `webhook_service.py`, `log_retriever.py`, `approval_service.py`, `pr_creator.py` |
| **Anireetha — AI & Pipeline Orchestration** | Root-cause analysis, multi-provider LLM routing (DeepSeek / Darkbloom / Gemini / Claude), docs lookup, and auto-poller | `gemini_analyzer.py`, `documentation_search.py`, `claude_patcher.py`, `pipeline_worker.py` |
| **Hadhish — Security, Sandbox & DevOps** | Unified-diff security rules, isolated Docker sandbox (`--network=none`, non-root), `pip-audit`, CI/CD, and containers | `patch_validator.py`, `docker_validator.py`, `security_scanner.py`, `sandbox/Dockerfile`, `backend/Dockerfile`, `dashboard/Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `sample-repo/` |
| **Sivaram — Frontend Dashboard & QA** | 10-page React/TypeScript/Tailwind UI, API hooks, automated test suite, and documentation | `dashboard/src/**` (all components, hooks, services, types, and 10 pages), `backend/app/tests/`, `README.md`, `END_TO_END_GUIDE.md` |
