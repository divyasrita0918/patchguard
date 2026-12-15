# PatchGuard — AI-Powered CI/CD Failure Detection & Automated Code Repair

PatchGuard is an end-to-end DevSecOps platform that automatically detects GitHub Actions CI/CD pipeline failures, analyzes root causes with **Google Gemini**, retrieves official documentation, generates minimal code patches with **Claude Code CLI**, validates them in an **isolated Docker sandbox** (`pytest` + `pip-audit`), and opens GitHub Pull Requests **only after explicit human approval**.

---

## Problem Statement & Why PatchGuard Is Needed

Modern engineering teams spend significant time triaging repetitive CI/CD failures—broken assertions, dependency issues, and regressions. Existing CI tools only report *that* a build failed; developers must still:
1. Dig through verbose workflow logs.
2. Identify the root cause and affected files.
3. Search documentation for fixes.
4. Write, test, and verify a minimal patch.
5. Open a pull request.

Existing naive "auto-fix" bots often lack sandboxing, risk prompt injection from untrusted logs, or auto-merge unsafe changes. PatchGuard solves this with a **security-first, human-gated pipeline**.

---

## System Architecture & Complete Workflow

```
GitHub Actions Failure ──► FastAPI Webhook (HMAC-SHA256 + Allowlist + Dedup)
                                │
                                ▼
                        Log Retrieval & Secret Redaction
                                │
                                ▼
                        Gemini AI Root-Cause Analysis (Structured JSON)
                                │
                                ▼
                        Official Documentation Search
                                │
                                ▼
                        Claude Code CLI Minimal Unified Diff
                                │
                                ▼
                        Patch Security Validator (Path Traversal & Danger Checks)
                                │
                                ▼
                        Isolated Docker Sandbox (non-root, --network=none, pytest + pip-audit)
                                │
                                ▼
                        React Dashboard & Human Approval Gate (Explicit Confirmation)
                                │
                                ▼
                        GitHub Pull Request Creation (Never Auto-Merged)
```

### Job Lifecycle States
`RECEIVED` → `ANALYZING` → `PATCHING` → `VALIDATING` → `AWAITING_APPROVAL` → `APPROVED` / `REJECTED` → `PR_CREATED` / `FAILED`

---

## Technologies Used

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy 2.0, SQLite, Pydantic v2, httpx, unidiff
- **AI Error Analysis:** Google Gemini API (`gemini-2.5-flash`)
- **AI Code Repair:** Claude Code CLI (`claude -p`)
- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Sandbox & Security:** Docker (`--network=none`, non-root, `--cap-drop=ALL`, resource limits), `pip-audit`, HMAC-SHA256 webhook verification, secret redaction
- **CI/CD:** GitHub Actions (`.github/workflows/ci.yml`)

---

## Project Structure

```text
PatchGuard/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── api/
│   │   ├── services/
│   │   │   ├── approval_service.py
│   │   │   ├── claude_patcher.py
│   │   │   ├── docker_validator.py
│   │   │   ├── documentation_search.py
│   │   │   ├── gemini_analyzer.py
│   │   │   ├── github_client.py
│   │   │   ├── log_retriever.py
│   │   │   ├── patch_validator.py
│   │   │   ├── pr_creator.py
│   │   │   ├── security_scanner.py
│   │   │   └── webhook_service.py
│   │   ├── workers/
│   │   │   └── pipeline_worker.py
│   │   └── tests/
│   ├── requirements.txt
│   └── Dockerfile
├── dashboard/
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── pages/
│   │   ├── services/
│   │   └── types/
│   ├── package.json
│   ├── nginx.conf
│   └── Dockerfile
├── sandbox/
│   └── Dockerfile
├── sample-repo/
│   ├── app/calculator.py
│   ├── tests/test_calculator.py
│   ├── requirements.txt
│   └── .github/workflows/ci.yml
├── .github/workflows/ci.yml
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## Installation & Environment Setup

### 1. Configure Environment Variables
```bash
cp .env.example .env
```
Edit `.env` and provide real credentials when running in production:
- `GEMINI_API_KEY`: From Google AI Studio.
- `ANTHROPIC_API_KEY`: From Anthropic Console (and install Claude Code CLI: `npm install -g @anthropic-ai/claude-code`).
- `GITHUB_TOKEN`: Fine-grained PAT with `Contents: Read & Write`, `Pull Requests: Read & Write`, `Actions: Read`.
- `GITHUB_WEBHOOK_SECRET`: Secret shared with your GitHub repository webhook.

> **Demo Mode:** If API keys are omitted and `ALLOW_DEMO_MODE=true`, PatchGuard clearly displays a `DEMO MODE ACTIVE` banner and uses explicit demo adapters without faking real API calls.

### 2. Build the Docker Sandbox Image (Recommended)
```bash
docker build -t patchguard-sandbox:latest -f sandbox/Dockerfile .
```

### 3. Run Locally (Development)

**Backend:**
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**Frontend Dashboard:**
```bash
cd dashboard
npm install
npm run dev
```
Open `http://localhost:5173`.

### 4. Run with Docker Compose
```bash
docker compose up --build -d
```
- Dashboard: `http://localhost:5173`
- Backend API & Docs: `http://localhost:8000/docs`

---

## GitHub Actions & Webhook Integration

1. Add `.github/workflows/ci.yml` to your Python repository (or reference it as a reusable workflow).
2. In your GitHub repository **Settings → Webhooks → Add webhook**:
   - **Payload URL:** `https://<your-patchguard-host>/api/webhooks/github`
   - **Content type:** `application/json`
   - **Secret:** Same value as `GITHUB_WEBHOOK_SECRET`
   - **Events:** Select **Workflow runs** (`workflow_run`).
3. Connect and allowlist the repository in PatchGuard's **GitHub Repositories** page.

---

## Running Tests

```bash
cd backend
pytest -v
```

---

## End-to-End Demonstration

1. Start the backend (`uvicorn app.main:app --port 8000`) and dashboard (`npm run dev`).
2. Open `http://localhost:5173` and click **Run Sample Repo Demo**.
3. PatchGuard runs `pytest` on `sample-repo/` (catching the intentional bug in `calculate_discount`), diagnoses it, generates a minimal unified diff, validates the patch in an isolated environment, runs `pip-audit`, and pauses at `AWAITING_APPROVAL`.
4. Navigate through **Failure Details**, **AI Diagnosis**, **Proposed Code Changes**, **Sandbox Validation**, and **Security Scan Results**.
5. Go to **Human Approval**, review the diff, click **Approve Patch**, confirm the dialog, and click **Create GitHub Pull Request**.

---

## Security Considerations

- **Webhook Verification:** Constant-time HMAC-SHA256 signature verification (`X-Hub-Signature-256`).
- **Repository Allowlisting & Deduplication:** Rejects unapproved repositories and duplicate `workflow_run` deliveries.
- **Prompt Injection Protection:** Untrusted CI logs are sanitized and delimited before AI analysis.
- **Secret Redaction:** Tokens, API keys, and private keys are redacted from logs prior to storage and UI rendering.
- **Patch Validation:** Rejects path traversal (`..`), absolute paths, `.env`/`.github/workflows/` edits, and dangerous calls (`eval`, `exec`, `shell=True`).
- **Docker Isolation:** Non-root user (`1000:1000`), `--network=none`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, memory/CPU/PID limits, execution timeouts, and no Docker socket mount.
- **Human-in-the-Loop:** Patches are never auto-approved or auto-merged.

---

## Future Enhancements
- Multi-language support (Node.js/TypeScript, Go, Rust) via pluggable language runners.
- GitHub App installation tokens for org-wide fine-grained permissions.
- Slack / Microsoft Teams interactive approval notifications.
