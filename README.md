# FoodResQ 2.0: An Explainable AI-Driven Food Redistribution and Demand Forecasting System Using Hybrid Quantum-Classical Optimization

FoodResQ 2.0 is a full-stack food redistribution, demand forecasting, explainable AI (SHAP), and hybrid quantum-classical optimization platform built with a **React + TypeScript + Tailwind CSS** frontend and a **Python backend**.

---

## Architecture Overview

- **Frontend (React 19 + TypeScript + Vite + Tailwind CSS + Leaflet + Recharts + i18next + jsPDF)**
  - Public landing page displaying the full platform title, system workflow, safety & verification principles, and Login/Sign Up navigation (zero private data exposed before login).
  - Four distinct role-protected dashboards: `/dashboard/admin`, `/dashboard/manager`, `/dashboard/donor`, and `/dashboard/recipient`.
  - Post-login top-right dynamic time-based greeting (`Good Morning` / `Good Afternoon` / `Good Evening` + `Welcome to FoodResQ2.0`), auto-updating on time boundaries, tab focus, and visibility changes.
  - Top-middle backend-enforced Global Search, top-right Language Selector (`en`, `es`, `fr`, `hi`, `te`), Notifications, Profile & Privacy Consents.
- **Python Backend (`/backend/`)**
  - Local/Preview runtime: `backend/main.py` (Python 3.11+ `ThreadingHTTPServer` + `ThreadPoolExecutor` background job pool, zero external pip dependencies required) proxied behind `server.ts` on port `3000`.
  - Production cloud ASGI entrypoint: `backend/fastapi_app.py` + `backend/requirements.txt` for Railway, Render, Fly.io, or Cloud Run.
  - Relational database: SQLite WAL (`foodresq.db`) locally with all 34 relational tables, foreign keys, CHECK constraints, and atomic `admin_singleton_lock (id = 1 CHECK)` — plus production Supabase PostgreSQL schema (`supabase/migrations/001_initial_schema.sql`) and Row Level Security policies (`supabase/rls_policies.sql`).

---

## Local Setup & Run Instructions

1. Copy `.env.example` to `.env` and populate any optional external keys (NVIDIA NIM, OAuth, SMTP, OSRM/ORS, Supabase):
   ```bash
   cp .env.example .env
   ```
2. Install Node.js dependencies and build/run:
   ```bash
   npm install
   npm run dev
   ```
   `server.ts` automatically starts the Python backend (`python3 backend/main.py` on `127.0.0.1:8000`) and serves the Vite frontend + API proxy on `http://localhost:3000`.
3. Run the Python automated test suite:
   ```bash
   python3 -m unittest backend/tests/test_foodresq.py -v
   ```

---

## Production Deployment

- **Frontend (Vercel)**: Deploy with `vercel.json` and point `/api/*` rewrites or `VITE_API_BASE_URL` to the hosted Python backend.
- **Backend (Render / Railway / Cloud Run)**:
  ```bash
  pip install -r backend/requirements.txt
  uvicorn backend.fastapi_app:app --host 0.0.0.0 --port $PORT
  ```
- **Database (Supabase PostgreSQL)**:
  Apply `supabase/migrations/001_initial_schema.sql` followed by `supabase/rls_policies.sql` in the Supabase SQL Editor.

---

## Security Architecture & Known Operational Boundaries

- **Single-Admin Enforcement**: Enforced atomically at the database layer via `admin_singleton_lock (id INTEGER PRIMARY KEY CHECK (id = 1))`. Public registration cannot create a second Admin, and Admin accounts cannot be deactivated or downgraded.
- **Password & Token Security**: Passwords use salted `scrypt` hashing (`backend/security.py`). Password reset tokens are single-use, hashed in DB, rate-limited, and return anti-enumeration responses. Session Bearer tokens are stored strictly in frontend JS memory (never `localStorage` or `sessionStorage`).
- **4-Digit Handover Verification Code**:
  - Generated exclusively by the backend CSPRNG service **after** atomic allocation commit (never by QAOA).
  - Stored as a transaction-bound salted HMAC-SHA256 hash plus an encrypted reveal payload readable **only** by the transaction's authenticated Recipient (`GET /api/verifications/:tx_id/recipient-code`).
  - Never exposed to Donors, Managers, Admins, notifications, or audit logs.
  - Enforces attempt limits, rate limiting, expiration, single-use replay prevention, and smart cancellation rollback.
- **Food Safety & Road-Route Hard Constraints**:
  - Expired, recalled, or safety-ineligible food is blocked from matching, optimization, and allocation commit.
  - Matching enforces **≤ 25.0 km road-route distance** via OSRM with a deterministic local arterial street-grid Dijkstra fallback (`local_arterial_road_graph`); straight-line distance is never substituted, and routing failure rejects the candidate explicitly.

---

## ML Forecasting & Exact SHAP Methodology

- Chronological 80/20 train/validation split (preventing temporal leakage), automated dataset quality validation, and 5 forecasting models (`linear_regression`, `random_forest`, `gradient_boosting`, `xgboost_regularized`, `seasonal_holt_winters`) evaluated on MAE, RMSE, R², and MAPE plus drift monitoring.
- **Exact Shapley Value (SHAP)** local and global feature attributions are computed strictly for ML surplus/demand models — never misused for optimization allocation explanations.

---

## Quantum Lab (QUBO + QAOA Simulation) Methodology & Honest Limitations

- Compares Classical baselines (**Greedy**, **Linear Programming**, **Mixed-Integer Programming**) against a **QUBO + depth-p QAOA exact $2^n$ complex statevector simulator** and a **Hybrid Quantum-Classical** selector using identical hard-constraint validation and **Jain's Fairness Index**.
- Enforces configurable resource caps (`max_qubits`, `max_depth`, `max_shots`, `timeout_ms`). If QAOA exceeds limits or times out, the engine executes an audited `classical_fallback` — never mislabeled as quantum.
- **Scope Honesty**: Quantum executions run on a classical statevector simulator (`quantum_simulation`), not real quantum hardware; no unverified quantum advantage is claimed.
- Allocation explanations use **Objective & Constraint Decomposition** (urgency, fairness, distance, expiry, and hard-constraint pass/fail logs), not SHAP.

---

## External Integrations & Environment Variables

See `.env.example` for the full list:
- `NVIDIA_NIM_API_KEY`, `NVIDIA_NIM_BASE_URL`, `NVIDIA_NIM_MODEL` (optional; deterministic role-scoped rule-based assistant operates automatically when unset).
- `GOOGLE_OAUTH_CLIENT_ID` (optional OAuth sign-in configuration).
- `OSRM_BASE_URL`, `ORS_API_KEY` (optional external road-routing; local arterial road graph is active when offline).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (optional transactional email delivery).
- `FOODRESQ_SESSION_SECRET`, `FOODRESQ_OTP_SECRET`, `ADMIN_EMERGENCY_RECOVERY_KEY` (set strong random values in production).

---

## Backup & Recovery

- Admins can export governance snapshots (settings + audit trail) directly from **Audit & Settings** and CSV/PDF reports from **Reports & Exports**.
- For SQLite WAL local deployments, create atomic online backups using `sqlite3 foodresq.db ".backup foodresq_backup.db"`. For Supabase PostgreSQL deployments, enable automated daily point-in-time recovery (PITR) snapshots.
