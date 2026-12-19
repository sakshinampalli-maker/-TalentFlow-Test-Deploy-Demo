# Validation Report — TalentFlow Recruitment Portal (Simulated Demo)

**Date:** 2026-12-19  
**Runtime:** Node.js `v26.2.0` (Windows)  
**Deployed Local URL:** `http://127.0.0.1:4173` (`NODE_ENV=production`, `dist/server/index.js`)  
**State Store:** `runtime/demo-state.json` (atomic temp-file + rename persistence)

---

## 1. Defect Found & Fixed During Validation

- **Issue (`src/server/app.js` — HTTP 413 socket reset):** During the initial `npm test` run (15 passed, 1 failed), `readJsonBody()` called `req.destroy()` immediately upon exceeding the `64 KB` payload limit. That tore down the TCP socket before the HTTP `413 Payload Too Large` JSON response finished flushing, causing the HTTP client (`fetch`/undici) to throw `UND_ERR_SOCKET: other side closed`.
- **Fix:** Added an up-front `Content-Length` check (`> 65536`), replaced `req.destroy()` with `req.resume()` plus an `aborted` guard, and added `Connection: close` on `413` responses so the client receives the structured `413` JSON reply cleanly.
- **Re-verification:** Rebuilt `dist/`, re-ran `npm run verify:bundle`, and re-ran `npm test` — **16/16 passed**.

---

## 2. Production Build & Integrity Verification

### `npm run build`
```text
Built talentflow-recruitment-portal-demo v1.0.0 -> dist/ (9 files, 156743 bytes, 0 external deps)
```

### `npm run verify:bundle`
```text
PASS: Verified 9 artifacts, SHA-256 digests, zero external CDNs/URLs, zero innerHTML, zero inline styles, synthetic @example.test seed data, and zero third-party deps.
```

### Artifact Checksums (`dist/manifest.json`)

| Path | Bytes | SHA-256 |
|---|---:|---|
| `data/seed.json` | 17,572 | `b2780b0c43ccc91f1c32d673bed0e3446319b09fa246f2726075fd98431a1453` |
| `public/app.js` | 58,678 | `a89284f6dd71fe491a9eb18ea8c9d6fcaa642e7a35b91efa1958b61c11c4a9c3` |
| `public/favicon.svg` | 277 | `ca7a4f5ff1490166e9c3de756b6e6a8e01b94f73fb61f580d34af8ba602d789a` |
| `public/index.html` | 9,841 | `275d014032a293cb39334c1d4badb67b6105161bc1885d8db4532a03b4726e8f` |
| `public/styles.css` | 18,121 | `575870b5db42652aa9a2b24de8bf6f0da4ed84dc4c91c7b6378de8fa2856fb4a` |
| `server/app.js` | 29,008 | `9c90e23738015027c2df9d6426376ed84e4236513fdadf24bc0c07e35771af87` |
| `server/domain.js` | 17,151 | `c2e3d645fdeb01277f7eac1ec3a343b8c1885221c80204c8b804126df9c8800d` |
| `server/index.js` | 2,559 | `b72441d5f4a4e4ca0453eb17552ab8a9f575168ee9273835f02505951ffe5f05` |
| `server/store.js` | 3,536 | `6443810958dc2b11b9640ff1ff5257474ce79841b19ded89f6925a550bcfb08a` |

---

## 3. Automated Test Suite (`npm test`)

```text
✔ API lifecycle: health, CRUD, stage transitions, persistence across restart, reset (299.8654ms)
✔ Security & boundary handling: traversal, dotfiles, malformed JSON, payload limit, reset disabled (33.671ms)
✔ Production bundle manifest exists and SHA-256 digests match (41.6653ms)
✔ Public assets contain zero external URLs, zero innerHTML, and zero inline styles (10.4845ms)
✔ Package has zero third-party runtime deps and seed uses only synthetic @example.test emails (3.1463ms)
✔ normalizeSkillList deduplicates case-insensitively and trims entries (5.3117ms)
✔ computeSkillMatch calculates transparent deterministic keyword overlap (0.6962ms)
✔ computeSkillMatch handles empty required skills safely (0.3064ms)
✔ validateStageTransition allows valid progressions and blocks invalid jumps (1.2848ms)
✔ validateJobPayload enforces required fields and salary ordering (1.5752ms)
✔ validateApplicationPayload enforces synthetic acknowledgment and email format (1.1542ms)
✔ validateInterviewPayload rejects past dates and accepts future UTC timestamps (1.624ms)
✔ validateScorecardPayload and validateNotePayload check bounds (0.8383ms)
✔ escapeCsvCell neutralizes formula injection and escapes quotes (0.8199ms)
✔ serializeCandidatesCsv includes headers and defends injected names (4.4193ms)
✔ computeDashboardMetrics aggregates totals and 6 funnel stages accurately (1.3831ms)
ℹ tests 16 | pass 16 | fail 0 | skipped 0 | duration_ms 624.614
```

### Coverage Summary
- **Domain logic:** skill normalization, deterministic keyword overlap, stage transition guards, input/field validation, past-date interview rejection, scorecard/note bounds, OWASP CSV formula injection neutralization, KPI & funnel aggregation.
- **API & persistence lifecycle:** health/readiness, security headers/CSP, license inventory endpoint, role creation, application submission, duplicate-email guard (`409`), paused-role guard (`409`), privacy-scoped receipt lookup (`404` on mismatch / `200` on match), invalid/valid stage transitions, scorecard update, note creation, future interview scheduling, CSV export, reset header confirmation guard (`400`), persistence across full server stop/restart, and guarded reset restore.
- **Security boundaries:** path traversal (`403`), dotfiles (`403`), missing static asset with extension (`404`), unsupported method (`405`), wrong `Content-Type` (`415`), malformed JSON (`400`), oversized payload `>64 KB` (`413`), and reset disabled (`403`).

---

## 4. Client Static Contract Checks

- `node --check dist/public/app.js`: **PASS** (valid ES module syntax).
- DOM ID consistency: **30** HTML IDs, **25** `getElementById()` references in `app.js`, **0** missing.
- Form error slot consistency: **11** `data-field-error` slots covering all **11** validated job fields, **0** missing.

---

## 5. Live Deployment & Smoke Verification

### Server Startup (`npm start`)
```json
{"ts":"2026-12-19T16:07:18.804Z","event":"server_started","url":"http://127.0.0.1:4173","env":"production","dataFile":"C:\\sakshi\\TalentFlow-Test-Deploy-Demo\\runtime\\demo-state.json","enableDemoReset":true}
```

### Live Smoke Check (`npm run smoke`)
```text
PASS: Live smoke check against http://127.0.0.1:4173
  ✓ GET / (200 + strict CSP)
  ✓ GET /styles.css (200)
  ✓ GET /app.js (200)
  ✓ GET /api/health (ok, 6 jobs, 12 candidates)
  ✓ GET /api/ready (ready)
  ✓ GET /api/dashboard (funnel 6 stages, 12 total candidates)
  ✓ GET /api/export/candidates.csv (200 + headers)
  ✓ GET /api/does-not-exist (404)
```

### Live Baseline KPI Snapshot
- `openRoles=5`, `activeCandidates=10`, `interviewsScheduled=3`, `offersExtended=1`, `hired=1`, `avgStageVelocityDays=9.3`
- Structured request logs confirmed sub-10ms responses with zero logged emails, notes, or query strings.

---

## 6. Pending / Blocked External Verifications

1. **Interactive Chrome Walkthrough & Screenshots (Blocked by Environment):**
   - Attempted automated browser verification of `http://127.0.0.1:4173`, but Chrome remote debugging was not active:
     `Could not find DevToolsActivePort for chrome at C:\sakshi nampalli\AppData\Local\Google\Chrome\User Data\DevToolsActivePort (ENOENT)`.
   - Once Chrome is running with remote debugging enabled via `chrome://inspect/#remote-debugging`, the full visual UI walkthrough and screenshot capture can be executed immediately against the live server.
2. **Docker Image Build (Not Executed):** `Dockerfile` is included as a blueprint, but Docker is not installed in this environment.
3. **Public Cloud Hosting Deploy (Not Executed):** `render.yaml` and `Procfile` are included as blueprints, with no hosting account or CLI connected.

---

## 7. Follow-up Fix — Candidate Details Drawer

- **Root causes found:**
  1. `.drawer { display: flex; }` overrode the browser's default `[hidden] { display: none; }` rule, leaving a blank white side panel permanently visible over the right side of the dashboard even when no candidate was selected.
  2. Desktop drawer width was `min(560px, 100vw)` — wider than desired — and two-column forms inside `.drawer` risked horizontal cramping at narrower widths.
- **Changes applied (`src/public/styles.css`, `src/public/app.js`, `tests/build.test.js`):**
  - Added global `[hidden] { display: none !important; }`.
  - Resized desktop `.drawer` to `width: 400px; max-width: 100vw;` (`100vh` / `100dvh`), with subtle slide-in respecting `prefers-reduced-motion`.
  - Darkened `.backdrop` overlay to `rgba(15, 23, 42, 0.5)`.
  - Stacked `.drawer .form-grid` to `1fr`, enforced `min-width: 0` / `overflow-wrap: anywhere`, locked body scroll (`body.drawer-open`), and set `overflow-x: clip` on `html, body`.
  - Added mobile `@media (max-width: 640px)` full-width drawer layout and single-column `.drawer .kv-grid`.
  - Updated `closeCandidateDrawer()` to clear drawer body/title/subtitle, unlock scroll, and restore focus to the trigger element; guarded `Escape` handler to close only open overlays.
- **Re-validation:**
  - `npm run build`: `dist/` rebuilt (`9 files, 159407 bytes, 0 external deps`).
  - `npm run verify:bundle`: **PASS**.
  - `npm test`: **17/17 passed** (added `Candidate Details drawer CSS & HTML prevent blank panel, enforce compact width, and support mobile`).
  - `node --check dist/public/app.js`: **PASS**.
  - `npm run smoke`: **PASS** (all 8 checks against `http://127.0.0.1:4173`), and live HTTP checks confirmed `styles.css` and `app.js` serve the updated rules.
  - Visual multi-viewport browser verification remains unexecuted here because Chrome remote debugging (`DevToolsActivePort`) was unavailable earlier.
