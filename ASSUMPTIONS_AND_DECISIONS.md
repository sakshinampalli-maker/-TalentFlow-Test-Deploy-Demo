# Assumptions, Architectural Decisions, and Limitations

## 1. Context & Assumptions

| ID | Assumption | Rationale |
|---|---|---|
| A-1 | No pre-existing codebase or supplied data files were present in the workspace. | `c:\sakshi\TalentFlow-Test-Deploy-Demo` was empty on inspection; confirmed with the user to build a self-contained simulated demo using original synthetic data. |
| A-2 | Deployment target is a local production-mode server (`http://127.0.0.1:4173`) plus cloud-ready config blueprints. | No cloud hosting CLI (`vercel`, `netlify`, `gh`, `docker`) or signed-in plugin accounts were available in the environment; confirmed with the user. |
| A-3 | All records represent fictional entities using reserved RFC 2606/6761 `@example.test` emails. | Avoids real personal data (PII) and ensures compliance with "use only supplied or licensed inputs." |
| A-4 | Salary bands are fictional USD demo ranges; interviews and offer stages are simulated locally. | No real HRIS, email provider, calendar API, or applicant notification service is integrated. |
| A-5 | Single-operator demo session concurrency. | File-backed atomic JSON persistence suits single-instance simulated demos without introducing external database infrastructure. |

## 2. Key Architectural Decisions

| ID | Decision | Alternatives Considered | Why Chosen |
|---|---|---|---|
| D-1 | **Zero third-party runtime/build dependencies** (pure Node.js built-ins + vanilla HTML/CSS/ES modules) | React/Vite/Express + npm registry packages | Eliminates unverified third-party license/supply-chain risk, removes offline/CDN fragility, yields fast startup and deterministic builds. |
| D-2 | **Deterministic keyword-overlap skill matching** labeled transparently in the UI | Opaque heuristic or LLM ranking | Explainable, reproducible, auditable (shows matched vs. missing keywords directly in the candidate drawer). |
| D-3 | **Strict server-side workflow state machine** (`ALLOWED_TRANSITIONS`) | Unrestricted stage drag-and-drop | Prevents invalid jumps (e.g., `Rejected → Hired` or `Applied → Hired`) and logs every stage change to the audit trail. |
| D-4 | **Strict Content Security Policy** (`script-src 'self'; style-src 'self'; font-src 'self'`) | Relaxed `'unsafe-inline'` CSP or external Google Fonts | Zero external CDNs, zero inline `<style>`/`style="..."` attributes, SVG bars for funnel visualization, and zero `innerHTML` usage (DOM built via `textContent` / `el()`). |
| D-5 | **Atomic JSON persistence** (write unique `.tmp` file + `fs.renameSync`) with rollback on mutation failure | In-memory only or raw `fs.writeFileSync` | Preserves state across server restarts while preventing torn/partial JSON writes during failures. |
| D-6 | **OWASP CSV formula-injection neutralization** on exports | Raw string CSV concatenation | Prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` to prevent spreadsheet formula execution. |
| D-7 | **Guarded demo reset** (`POST /api/admin/reset` requires `X-Demo-Confirm: reset` and honors `ENABLE_DEMO_RESET=false`) | Unprotected reset route | Prevents accidental wipes via simple GET/CSRF links and lets operators lock shared deployments read/append-only. |
| D-8 | **PII-safe structured request logs** | Logging full request URLs and JSON bodies | Logs method, path, status, duration, and `requestId` only—never emails, notes, or query strings. |
| D-9 | **Built-in `node:test` + bundle integrity script** (`scripts/verify-bundle.mjs`) | External test runners (Jest/Vitest) | Keeps zero dependency footprint while executing real unit, HTTP integration, security, and SHA-256 artifact checks. |

## 3. Compliance & Licensing Boundary

- Zero third-party runtime packages (`dependencies` is absent in `package.json`).
- Zero external fonts, stock photos, icon packs, analytics scripts, or CDN URLs (verified automatically by `scripts/verify-bundle.mjs` and `tests/build.test.js`).
- Original hand-authored SVG brand mark and navigation icons; deterministic CSS initial avatars.
- Synthetic seed dataset explicitly marked `"synthetic": true` with `@example.test` addresses only.
- Original code released under MIT (`LICENSE`).

## 4. Known Limitations (Honest Scope)

1. **No authentication / RBAC**: Designed as a single-reviewer local demo. Do **not** expose publicly with real candidate data without adding authentication, session management, CSRF tokens, and role-based access control.
2. **Single-node JSON storage**: Not suitable for high-concurrency multi-replica production traffic. Production scaling should replace `src/server/store.js` with PostgreSQL or another ACID database.
3. **No external integrations**: Candidate applications, interview scheduling, and offer states do not send real emails, SMS messages, or calendar invitations.
4. **Simple keyword matching**: Case-insensitive exact keyword overlap does not understand synonyms (e.g., `JS` vs. `JavaScript`) and is **not** a fair or sufficient hiring decision tool—human review is always required.
5. **Cloud blueprints unexecuted locally**: `Dockerfile`, `render.yaml`, and `Procfile` are provided as ready-to-use deployment blueprints; Docker was not installed locally, and no cloud account was connected, so only the **local production build (`dist/`)** was deployed and executed live here.
6. **File upload / resume parsing omitted**: Text-only synthetic skill/summary fields are used to avoid storing untrusted binary documents in a simulated demo.
